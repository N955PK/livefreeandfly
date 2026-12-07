"""Grading archived forecasts against the sensors: which forecasts are graded, how they are paired, what is shown."""
import json

import pandas as pd
import pytest

from tahoe_snow import grade

TODAY = pd.Timestamp("2026-12-10")
COLUMNS = ["resort", "elevation", "date", "lead_day", "model", "snow_cm", "liquid_mm"]


def archive(folder, name, generated, rows):
    path = folder / "archive" / "2026" / "12" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"generated_utc": generated, "columns": COLUMNS, "rows": rows}))


def blend(resort, date, lead, liquid, elevation="summit", model="blend"):
    return [resort, elevation, date, lead, model, 0.0, liquid]


def test_the_latest_run_wins_and_only_blend_rows_count(tmp_path):
    archive(tmp_path, "01_06z_a.json", "2026-12-01T06:00:00Z",
            [blend("palisades", "2026-12-02", 1, 5.0), blend("palisades", "2026-12-02", 1, 9.0, model="gfs")])
    archive(tmp_path, "01_18z_a.json", "2026-12-01T18:00:00Z", [blend("palisades", "2026-12-02", 1, 7.0)])
    frame = grade.read_archive([tmp_path])
    assert frame["liquid_mm"].tolist() == [7.0]


def test_an_empty_archive_reads_as_an_empty_table(tmp_path):
    assert grade.read_archive([tmp_path]).empty


def test_only_corrected_mountains_at_the_station_elevation_are_graded(tmp_path, monkeypatch):
    monkeypatch.setattr(grade, "gradable", lambda: {"palisades": ("st", "mid")})
    archive(tmp_path, "01_06z_a.json", "2026-12-01T06:00:00Z",
            [blend("palisades", "2026-12-02", 1, 10.0, elevation="mid"),
             blend("palisades", "2026-12-02", 1, 99.0, elevation="summit"),
             blend("elsewhere", "2026-12-02", 1, 99.0, elevation="mid")])
    seen = []

    def observe(station, start, end):
        seen.append((station, start, end))
        return pd.Series({pd.Timestamp("2026-12-02"): 8.0})

    pairs = grade.pair(grade.read_archive([tmp_path]), TODAY, observe)
    assert pairs[["lead_day", "forecast_mm", "observed_mm"]].values.tolist() == [[1, 10.0, 8.0]]
    assert seen == [("st", "2026-12-01", "2026-12-02")]


def test_days_not_yet_settled_and_unread_stations_are_left_out(tmp_path, monkeypatch):
    monkeypatch.setattr(grade, "gradable", lambda: {"a": ("good", "summit"), "b": ("down", "summit")})
    archive(tmp_path, "01_06z_a.json", "2026-12-01T06:00:00Z",
            [blend("a", "2026-12-02", 1, 4.0), blend("a", "2026-12-09", 1, 4.0), blend("b", "2026-12-02", 1, 4.0)])

    def observe(station, start, end):
        if station == "down":
            raise RuntimeError("no answer")
        return pd.Series({pd.Timestamp("2026-12-02"): 2.0, pd.Timestamp("2026-12-09"): 2.0})

    pairs = grade.pair(grade.read_archive([tmp_path]), TODAY, observe)
    assert pairs["resort"].tolist() == ["a"] and pairs["date"].tolist() == [pd.Timestamp("2026-12-02")]


def pairs_of(rows):
    return pd.DataFrame(rows, columns=["lead_day", "forecast_mm", "observed_mm"]).assign(
        station="s", date=pd.Timestamp("2026-12-02"))


def test_the_table_scores_each_lead_with_enough_days():
    wet, dry = 10 * 25.4, 0.0
    rows = [[1, wet + 25.4, wet]] * 60 + [[1, dry + 2.54, dry]] * 60 + [[5, 1.0, 1.0]] * 5
    table = grade.table(pairs_of(rows))
    # Lead 5 has five days, too few to show. Lead 1: half the days miss by 1 in, half by 0.1 in.
    assert table == [["1", "120", "0.55", "111%", "1.00"]]


def test_a_dry_stretch_has_no_wet_day_error():
    rows = [[0, 0.5, 0.0]] * 100 + [[0, 0.0, 0.0]] * 5
    assert grade.table(pairs_of(rows)) == []  # measured total is zero, so no share to quote


def test_the_section_waits_until_something_is_graded():
    empty = grade.section(grade.pair(grade.read_archive([]), TODAY))
    assert empty["rows"] == [] and empty["columns"] == [] and empty["title"] == "Live forecasts."


def test_the_section_names_what_it_holds():
    rows = [[1, 12.7, 10.0]] * 100
    section = grade.section(pairs_of(rows))
    assert section["columns"] == grade.COLUMNS and section["rows"][0][0] == "1" and section["upright"]
    assert "Dec 2" in section["note"] and "1 snow sensors" in section["note"]


def test_the_command_writes_the_section(tmp_path, monkeypatch):
    monkeypatch.setattr(grade, "gradable", lambda: {"a": ("good", "summit")})
    days = pd.date_range("2026-08-01", periods=100)
    rows = [blend("a", f"{day:%Y-%m-%d}", 1, 3.0) for day in days]
    archive(tmp_path, "01_06z_a.json", "2026-08-01T06:00:00Z", rows)
    out = tmp_path / "grade.json"
    result = grade.run([tmp_path], out, TODAY,
                       lambda s, a, b: pd.Series(3.0, index=days))
    assert json.loads(out.read_text()) == result and result["rows"][0][:2] == ["1", "100"]
