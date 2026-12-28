import gzip
import json
from datetime import datetime, timedelta, timezone

import pandas as pd

from tahoe_snow import pipeline, reports, stake_scores

END = datetime(2026, 12, 27, 13, tzinfo=timezone.utc)


def observation(inches=3, time="07:00:00"):
    data = {"LastUpdate": f"2026-12-27T{time}-0800",
            "MidMountainArea": {"Name": "Palisades Mid-Mountain, el. 8000'", "Last24HoursIn": inches}}
    return reports.row("palisades", {"SnowReport": data}, {}, END + timedelta(hours=5))


def test_use_measurement_not_update_time():
    row = observation()
    assert row["measurement"]["start_utc"] == "2026-12-26T13:00:00Z"
    assert row["measurement"]["end_utc"] == "2026-12-27T13:00:00Z"
    assert row["measurement"]["plots"]["mid"]["elevation_ft"] == 8000
    assert reports.measurement("mammoth", {}, row["day"])["end_utc"] is None
    spring = reports.measurement("alpine", {}, "2026-03-08")
    assert spring["start_utc"] == "2026-03-07T13:00:00Z"
    assert spring["end_utc"] == "2026-03-08T12:00:00Z"


def save(root, hours, amount):
    published = END - timedelta(hours=hours)
    ends = [(END - timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M:%SZ") for h in range(24, -1, -1)]
    values = {"blend": [99] + [0] * 23 + [amount], "short": [1] * 24 + [None]}
    level = {"elevation_ft": 7470, "snow_in": values}
    doc = {"hour_ends_utc": ends, "published_utc": published.isoformat(),
           "resorts": {"palisades": {"mid": level}}}
    folder = root / "hourly" / "2026-12"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{published.isoformat()}.json.gz").write_bytes(gzip.compress(json.dumps(doc).encode()))


def test_cutoffs_complete_hours_and_revisions(tmp_path):
    for lead in (1, 2, 3, 5, 7):
        save(tmp_path, lead * 24 + 8, lead)
    save(tmp_path, 23, 100)
    save(tmp_path, 24, 0)
    data = [observation(4), observation(6, "08:00:00"), observation(50, "04:00:00"), {}]
    rows = list(stake_scores.replay(tmp_path, data))
    assert [(r["lead_days"], r["forecast_in"]) for r in rows] == [(1, 0), (2, 2), (3, 3), (5, 5), (7, 7)]
    assert all(r["actual_in"] == 6 and r["model"] == "blend" for r in rows)
    assert rows[0]["stake_ft"] == 8000 and rows[0]["forecast_ft"] == 7470
    assert not list(stake_scores.replay(tmp_path, [observation("--")]))


def test_dry_days_are_real_and_stale_runs_are_skipped(tmp_path):
    save(tmp_path, 48, 2)
    path = tmp_path / "reports.jsonl"
    path.write_text(json.dumps(observation(0)) + "\n")
    stake_scores.score(tmp_path, path)
    score, = json.loads((tmp_path / "stake-scores.json").read_text())
    assert score["lead_days"] == 2 and score["bias_in"] == score["mae_in"] == 2
    assert score["snowy_mae_in"] is None and score["days"] == 1


def test_full_hourly_archive_separate_from_public_payload(tmp_path, monkeypatch):
    stage = tmp_path / "stage"
    monkeypatch.setenv("SNOW_HOURLY_STAGE", str(stage))
    monkeypatch.setattr(pipeline, "DATA", tmp_path)
    monkeypatch.setattr(pipeline.config, "resorts_in", lambda key: [pipeline.RESORTS["palisades"]])
    monkeypatch.setattr(pipeline, "observed", lambda *args: None)
    monkeypatch.setattr(pipeline, "add_season", lambda *args: {})
    monkeypatch.setattr(pipeline, "ENS_MODELS", {})
    now = pd.Timestamp("2026-12-20 13:00")
    hours = pipeline.forecast_hours(now.normalize(), "America/Los_Angeles", now)
    weather = pd.DataFrame({"precipitation": 1.0}, index=hours)
    monkeypatch.setattr(pipeline.openmeteo, "forecast", lambda *a, **kw: {"a": weather, "b": weather})

    def model(frame, name, resort, *args):
        fields = "snow_cm liquid_mm slr snow_fraction snow_level_m wind_ms temp_c cloud_pct gust_ms wind_from_deg"
        h = pd.DataFrame(1., index=hours, columns=fields.split())
        h["snow_cm"] = 2.54
        if name == "b":
            h.loc[hours[-1], "snow_cm"] = float("nan")
        return {label: {"hourly": h} for label in resort.elevations()}

    monkeypatch.setattr(pipeline, "model_snow", model)
    pipeline.run("tahoe", now.tz_localize("UTC"))
    assert "_verification" not in (tmp_path / "forecast/tahoe.json").read_text()
    stake_scores.archive(tmp_path, stage)
    doc = stake_scores.read_run(next(tmp_path.glob("hourly/*/*.gz")))
    assert len(doc["hour_ends_utc"]) == 336
    assert doc["hour_ends_utc"][0] == doc["generated_utc"]
    for level in doc["resorts"]["palisades"].values():
        series = level["snow_in"]
        assert series["a"] == series["blend"] == [1.] * 336
        assert series["b"][-1] is None


def test_regional_feeds_and_local_dates():
    def read(key, stamp, field, name):
        report = {"LastUpdate": stamp, field: {"Name": name, "Last24HoursIn": 8}}
        return reports.row(key, {"SnowReport": report}, {}, END)

    co = read("steamboat", "2026-12-27T05:01:00-0700", "MidMountainArea", "Mid-Mountain")
    assert co["measurement"]["end_utc"] == "2026-12-27T12:00:00Z"
    assert co["measurement"]["plots"]["mid"]["elevation_ft"] == 9080
    wa = read("alpental", "2026-12-27T14:00:00Z", "MidMountainArea", "Alpental Mid")
    assert wa["measurement"]["end_utc"] == "2026-12-27T13:00:00Z"
    assert wa["measurement"]["plots"]["mid"]["elevation_ft"] == 4350
    telemetry = read("alpental", "2026-12-28T02:00:00Z", "MidMountainArea", "Alpental Mid")
    assert telemetry["measurement"]["end_utc"] is None
    ut = read("alta", "2026-12-27T11:00:00Z", "BaseArea", "Mountain")
    assert ut["stakes"]["mid"]["last24_in"] == 8
    assert ut["measurement"]["end_utc"] == "2026-12-27T11:00:00Z"
    assert read("alta", "2026-12-27T12:00:00Z", "BaseArea", "Mountain")["measurement"]["end_utc"] is None
    east = read("sugarbush", "2026-12-27T06:00:00Z", "SummitArea", "Summit")
    assert east["day"] == "2026-12-27" and east["measurement"]["end_utc"] is None
    assert {reports.ALL_REGIONS[reports.ALL_RESORTS[k].region].collector
            for k in reports.MOUNTAINS} == {"main", "west", "north", "canada", "east"}


def test_regional_handoff_keeps_the_original_publication(tmp_path):
    old = tmp_path / "hourly/2020-01/2020-01-01T00-00-00Z_colorado.json.gz"
    old.parent.mkdir(parents=True)
    old.write_bytes(b"old")
    stage = tmp_path / "stage"
    stage.write_text(json.dumps({"region": "colorado", "resorts": {"steamboat": {}}}))
    stake_scores.relay(tmp_path, stage)
    path, = tmp_path.glob("hourly/*/*.gz")
    run = stake_scores.read_run(path)
    assert "steamboat" in run["resorts"]
    assert run["published_utc"].replace(":", "-") in path.name
    assert not old.exists()


def test_cached_feeds_survive_source_failures_and_deduplicate(tmp_path, monkeypatch):
    report = {"LastUpdate": "2026-12-27T11:00:00Z", "BaseArea": {"Name": "Mountain", "Last24HoursIn": 8}}
    feeds = {"resorts": {"alta": {"SnowReport": report}}}
    (tmp_path / "independents.json").write_text(json.dumps(feeds))
    (tmp_path / "boyne.json").write_text("bad data")

    def offline(url):
        raise OSError("offline")

    monkeypatch.setattr(reports, "get", offline)
    path = tmp_path / "reports.jsonl"
    for _ in range(2):
        reports.main(path, tmp_path)
    assert json.loads(path.read_text())["resort"] == "alta"
