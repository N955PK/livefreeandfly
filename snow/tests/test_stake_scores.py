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
