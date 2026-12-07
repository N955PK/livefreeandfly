"""Grade the archived live forecasts against what the snow sensors measured, by lead day.

Every forecast run archives the blended daily water for each mountain (``pipeline.run``). Once a day is over and the
sensor's reading for it is in, the forecast for it made ``lead`` days ahead can be scored: the same measure the
back-tests use ("Water" on the scorecard), but on forecasts that were really issued, so lead days beyond the first can
be seen. Only water is graded: snowfall has no sensor measure to match it, and a depth gain counts settling and
melt as snow.

The measured water of a station-day is the larger of the gauge's and the pillow's gain, never below zero, as
``calibrate.observed_daily`` takes it. A mountain is graded at the elevation nearest its corrected station, and only if
the forecast was corrected against that station (``pipeline.correcting_station``), so a station that is merely shown
never grades anything.
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

from tahoe_snow import pipeline
from tahoe_snow.config import ALL_STATIONS, MM_PER_IN, RESORTS
from tahoe_snow.sources import cdec, snotel

TITLE = "Live forecasts."
WAITING = ("Every forecast this page shows is archived and graded against the snow sensors by lead day as it comes "
           "due. The table fills in once enough days have been scored.")
COLUMNS = ["Days ahead", "Station-days", "Water error (in)", "Total vs measured", "Error on wet days (in)"]
# A day's reading is trusted only this long after the day ends: sensors report late, and a pillow's last hours are
# often filled in the next day.
SETTLE_DAYS = 2
# A lead day is shown once this many station-days have been scored.
MIN_DAYS = 100
# A day with at least this much measured water is a wet day (inches).
WET_IN = 0.25
SOURCES = {"snotel": lambda triplet, start, end: snotel.daily(triplet, start, end),
           "cdec": lambda triplet, start, end: cdec.daily(triplet.split(":")[0], start, end)}


def read_archive(folders: list[Path]) -> pd.DataFrame:
    """The blended daily water of every archived forecast: resort, elevation, date, lead_day, liquid_mm, and the run's
    time. Where a day was forecast more than once at the same lead (several runs in a day), the latest run is kept."""
    frames = []
    for folder in folders:
        for path in sorted(Path(folder).glob("archive/*/*/*.json")):
            data = json.loads(path.read_text())
            frame = pd.DataFrame(data["rows"], columns=data["columns"])
            if "liquid_mm" not in frame or "model" not in frame:
                continue
            frame = frame[(frame["model"] == "blend") & frame["liquid_mm"].notna()]
            frames.append(frame.assign(generated=pd.Timestamp(data["generated_utc"]).tz_localize(None))
                          [["resort", "elevation", "date", "lead_day", "liquid_mm", "generated"]])
    if not frames:
        return pd.DataFrame(columns=["resort", "elevation", "date", "lead_day", "liquid_mm", "generated"])
    table = pd.concat(frames).sort_values("generated")
    table["date"] = pd.to_datetime(table["date"])
    return table.drop_duplicates(["resort", "elevation", "date", "lead_day"], keep="last")


def graded_elevation(resort) -> str:
    """The label of the elevation nearest the mountain's corrected station."""
    station = ALL_STATIONS[resort.station]
    return min(resort.elevations().items(), key=lambda item: abs(item[1] - station.elev_m))[0]


def gradable() -> dict:
    """Resort key -> (station key, elevation label), for the mountains whose forecast is corrected against a sensor
    that this module can read."""
    out = {}
    for key, resort in RESORTS.items():
        station = pipeline.correcting_station(resort)
        if station is not None and ALL_STATIONS[station].source in SOURCES:
            out[key] = (station, graded_elevation(resort))
    return out


def observed_water(station: str, start: str, end: str) -> pd.Series:
    """Measured water (mm) of each day the station reported, dated as its own daily readings are."""
    info = ALL_STATIONS[station]
    gains = snotel.daily_gains(SOURCES[info.source](info.triplet, start, end))
    swe = gains["swe_gain_mm"] if "swe_gain_mm" in gains else pd.Series(np.nan, index=gains.index)
    prec = gains["prec_gain_mm"] if "prec_gain_mm" in gains else pd.Series(np.nan, index=gains.index)
    water = np.maximum(prec.fillna(-1), swe.fillna(-1)).where(prec.notna() | swe.notna())
    return water.clip(lower=0).dropna()


def pair(archive: pd.DataFrame, today: pd.Timestamp, observe=observed_water) -> pd.DataFrame:
    """Each graded forecast beside what was measured: lead_day, station, forecast_mm, observed_mm. ``observe`` is
    ``observed_water``; a station it cannot read is skipped."""
    chosen = gradable()
    last = today.normalize() - pd.Timedelta(days=SETTLE_DAYS)
    archive = archive[archive["resort"].isin(chosen) & (archive["date"] <= last)]
    wanted = archive["resort"].map(lambda resort: chosen[resort][1])
    archive = archive[wanted == archive["elevation"]]
    out = []
    for station in sorted({chosen[resort][0] for resort in archive["resort"].unique()}):
        resorts = [resort for resort, (key, _) in chosen.items() if key == station]
        mine = archive[archive["resort"].isin(resorts)]
        start, end = mine["date"].min() - pd.Timedelta(days=1), mine["date"].max()
        try:
            measured = observe(station, start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
        except (RuntimeError, OSError, ValueError, KeyError, IndexError) as error:
            print(f"{station}: observations FAILED {str(error)[:200]}", flush=True)
            continue
        # One station can serve several mountains; each forecast is scored once per mountain.
        joined = mine.assign(station=station, observed_mm=mine["date"].map(measured)).dropna(subset=["observed_mm"])
        out.append(joined.rename(columns={"liquid_mm": "forecast_mm"})
                   [["resort", "station", "date", "lead_day", "forecast_mm", "observed_mm"]])
    if not out:
        return pd.DataFrame(columns=["resort", "station", "date", "lead_day", "forecast_mm", "observed_mm"])
    return pd.concat(out)


def table(pairs: pd.DataFrame) -> list[list[str]]:
    """One row per lead day with at least ``MIN_DAYS`` station-days: the mean miss, the forecast total as a share
    of the measured one, and the mean miss on wet days."""
    rows = []
    for lead, group in pairs.groupby("lead_day"):
        if len(group) < MIN_DAYS or group["observed_mm"].sum() <= 0:
            continue
        miss = (group["forecast_mm"] - group["observed_mm"]).abs() / MM_PER_IN
        wet = group["observed_mm"] >= WET_IN * MM_PER_IN
        rows.append([str(int(lead)), f"{len(group):,}", f"{miss.mean():.2f}",
                     f"{group['forecast_mm'].sum() / group['observed_mm'].sum():.0%}",
                     f"{miss[wet].mean():.2f}" if wet.any() else "n/a"])
    return rows


def section(pairs: pd.DataFrame) -> dict:
    """The scorecard's live section: the table and a note that says what it holds."""
    rows = table(pairs)
    if not rows:
        return {"title": TITLE, "note": WAITING, "columns": [], "rows": []}
    first, last = pairs["date"].min(), pairs["date"].max()
    note = (f"Forecast water against what {pairs['station'].nunique()} snow sensors measured, for the days "
            f"{first:%b %-d} to {last:%b %-d}: the forecast made that many days ahead, as it was published. "
            f"Wet days are those with at least {WET_IN:g} in measured. Snowfall is not graded, as no sensor measures it.")
    # "upright": one row per lead day, however many columns; the page turns other wide tables on their side.
    return {"title": TITLE, "note": note, "columns": COLUMNS, "rows": rows, "upright": True}


def run(folders: list[Path], out: Path, today: pd.Timestamp | None = None, observe=observed_water) -> dict:
    """Grade the archives in ``folders`` and write the live section to ``out``."""
    today = pd.Timestamp.now("UTC").tz_localize(None) if today is None else today
    result = section(pair(read_archive(folders), today, observe))
    out.write_text(json.dumps(result, separators=(",", ":")))
    return result
