"""One forecast run: fetch, correct, convert to snow, blend, and write the site's JSON."""
import functools
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from tahoe_snow import biascorrect, blend, cache, config, powder, reports, season, usage
from tahoe_snow.config import ALL_STATIONS, DATA, DET_MODELS, ENS_MODELS, M_PER_FT, MM_PER_IN, MODELS, REGIONS, RESORTS
from tahoe_snow.snow import features, phase, ratio
from tahoe_snow.snow.model import SnowModel
from tahoe_snow.sources import abrivers, acis, bcasws, cdec, nws, openmeteo, snotel

# Two weeks. Past day 10 only the models that run that far are in the blend (ICON stops near 7 days, GEM at 10).
DAYS = 14
HISTORY_DAYS = 7
DETERMINISTIC_DAYS = 5
MAX_GAP_H = 6
DELTAS_C = np.arange(-4.0, 4.01, 1.0)
LAPSE_M_PER_C = 1000.0 / 6.5
DEFAULT_PHASE = ("wet-bulb logistic", {"center_c": 0.5, "width_c": 0.4})
CM_PER_IN = MM_PER_IN / 10
MPH_PER_MS = 2.23694
WINDOWS = {"next24": (0, 24), "next72": (0, 72), "days4to5": (72, 120), "days6to10": (120, 240)}
# A station's hourly temperature older than this is not a current reading.
CURRENT_TEMP_H = 3
# Days of a daily climate record read for the latest day it has (it runs some days behind).
DAILY_RECORD_DAYS = 10
# The regions the single forecast.json still covers.
HOME_REGIONS = ("tahoe", "mammoth")
ENSEMBLE_VARS = ["precipitation", "temperature_2m"]
# A region whose build failed waits this long before it is tried again, twice as long after each further failure up
# to the ceiling, so one region that keeps failing cannot hold the others back or spend the day's allowance.
RETRY_FIRST_MIN = 30
RETRY_CEILING_MIN = 240
STAMP = "%Y-%m-%dT%H:%M:%SZ"


def load_snow_model(region: str | None = None) -> tuple:
    """The trained snow model when its files exist, else Kuchera with a default rain/snow split. The rain/snow
    split and the snow ratio are each the region's own where one was fitted, else the Sierra's."""
    try:
        kind, params = phase.load(region)
    except FileNotFoundError:
        kind, params = DEFAULT_PHASE
    try:
        sidecar = ratio.described(region)
        described = (f"trained on {sidecar['events']} hand-measured {sidecar.get('where', 'Sierra')} snow days at "
                     f"{sidecar['stations']} stations, {sidecar['first_date'][:4]} to {sidecar['last_date'][:4]}")
        return SnowModel(ratio.load(region), kind, params), described
    except FileNotFoundError:
        return SnowModel(ratio.Kuchera(), kind, params), "Kuchera (trained model not yet fitted)"


def load_corrections() -> dict:
    """The liquid correction for each region that has one fitted (bias.json for Tahoe, bias_<region>.json)."""
    out = {}
    for region in {resort.region for resort in RESORTS.values()}:
        path = MODELS / ("bias.json" if region == "tahoe" else f"bias_{region}.json")
        if path.exists():
            out[region] = biascorrect.from_json(json.loads(path.read_text()))
    return out


def load_weights(region: str | None = None) -> dict:
    """Blend weights per model from held-out water error: the region's own where they were fitted
    (weights_<region>.json), else the Sierra's; equal weights when neither file is there."""
    own = MODELS / f"weights_{region}.json"
    path = own if region and own.exists() else MODELS / "weights.json"
    return json.loads(path.read_text()) if path.exists() else {}


def forecast_variables(region: str) -> list:
    """What a mountain's forecast asks each model for: the surface fields and the region's pressure levels."""
    return (openmeteo.FORECAST_SURFACE_VARS + openmeteo.level_variables(config.levels_for(region))
            + [openmeteo.WIND_DIRECTION])


def usable_levels(profile: pd.DataFrame, region: str) -> pd.DataFrame:
    """The profile without any of the region's low or high levels that a model reports for only part of the forecast.

    A level with holes would leave holes in the column wherever it is the nearest one, so a low level is used
    only where it is there for every hour the 850 hPa level is; otherwise the column is held from 850 hPa down,
    as it is everywhere the low levels are not read."""
    there = profile["temperature_850hPa"].notna() if "temperature_850hPa" in profile else None
    drop = []
    for level in REGIONS[region].low_levels + REGIONS[region].high_levels:
        columns = [f"{name}_{level}hPa" for name in openmeteo.LEVEL_VARS]
        if there is None or not all(c in profile and profile.loc[there, c].notna().all() for c in columns):
            drop += [c for c in columns if c in profile]
    return profile.drop(columns=drop) if drop else profile


def fill_profile(frame: pd.DataFrame) -> pd.DataFrame:
    """Fill short gaps in time (models that report upper-air fields every 3 or 6 hours)."""
    level_columns = [c for c in frame.columns if c.endswith("hPa") and c != openmeteo.WIND_DIRECTION]
    frame = frame.copy()
    frame[level_columns] = frame[level_columns].interpolate(limit=MAX_GAP_H, limit_area="inside")
    if openmeteo.WIND_DIRECTION in frame:
        frame[openmeteo.WIND_DIRECTION] = frame[openmeteo.WIND_DIRECTION].ffill(limit=MAX_GAP_H)
    return frame


def shifted(hourly: pd.DataFrame, delta_c: float) -> pd.DataFrame:
    """Hourly features for a column uniformly warmer by ``delta_c``."""
    out = hourly.copy()
    temperature_columns = [c for c in out.columns if c.startswith("t") and c != "tmax_col" and c[1:].isdigit()]
    out[temperature_columns + ["tw0", "tmax_col"]] += delta_c
    out["snow_level_m"] += delta_c * LAPSE_M_PER_C
    return out


def local_days(index: pd.DatetimeIndex, tz: str) -> pd.DatetimeIndex:
    return index.tz_localize("UTC").tz_convert(tz).tz_localize(None).normalize()


def forecast_hours(today: pd.Timestamp, tz: str, now: pd.Timestamp) -> pd.DatetimeIndex:
    """The hours a mountain's forecast covers, in UTC: from a week before the local day began (so the page can show
    recent history and total the storm in progress) to the end of the forecast.

    The models report on the UTC hour. Where the clock is half an hour off it (Newfoundland), local midnight falls
    on a half hour, and hours counted from it matched none of the models' and the whole forecast came out empty.
    So the count starts on the hour at or before local midnight.
    """
    midnight = today.tz_localize(tz).tz_convert("UTC").tz_localize(None).floor("h")
    return pd.date_range(midnight - pd.Timedelta(hours=HISTORY_DAYS * 24), now + pd.Timedelta(hours=DAYS * 24 - 1), freq="h")


def correcting_station(resort) -> str | None:
    """The station the mountain's forecast is corrected against: its paired station, unless that one is only shown
    or the mountain is left as the models have it."""
    if resort.station is None or not resort.corrected or not ALL_STATIONS[resort.station].corrects:
        return None
    return resort.station


def corrected_liquid(precip: pd.Series, model: str, station: str | None, today: pd.Timestamp,
                     correction: biascorrect.Correction | None, tz: str) -> pd.Series:
    """Hourly liquid scaled so each local day's total equals the bias-corrected total.

    A place with no station is left as the models have it: a map borrowed from other stations did no better
    than that in testing, and at Gem Pass it did worse.
    """
    if correction is None or station is None:
        return precip
    days = local_days(precip.index, tz)
    totals = precip.groupby(days).transform("sum")
    lead = np.clip((days - today).days, 0, None)
    factor = np.ones(len(precip))
    for lead_day in np.unique(lead):
        mask = lead == lead_day
        factor[mask] = correction.factor(model, station, int(lead_day), totals.to_numpy()[mask])
    return precip * factor


def model_snow(frame: pd.DataFrame, model: str, resort, snow_model: SnowModel, today: pd.Timestamp,
               correction) -> dict:
    """Per-elevation hourly snow for one deterministic model, plus what the ensemble step needs."""
    profile = fill_profile(frame)
    if profile[[c for c in profile.columns if c.startswith("temperature_") and c.endswith("hPa")]].isna().all().all():
        return {}
    profile = usable_levels(profile, resort.region)
    liquid = corrected_liquid(profile["precipitation"], model, correcting_station(resort), today, correction,
                              REGIONS[resort.region].tz)
    out = {}
    for label, elev_m in resort.elevations().items():
        hourly = features.hourly_features(profile, elev_m)
        result = snow_model.snowfall(hourly, liquid, elev_m)
        result["wind_ms"] = hourly["wind0"]
        result["wind_from_deg"] = profile[openmeteo.WIND_DIRECTION] if openmeteo.WIND_DIRECTION in profile else np.nan
        result["temp_c"] = hourly["t0"]
        result["cloud_pct"] = profile["cloud_cover"] if "cloud_cover" in profile else np.nan
        # Gusts: at the base, the model's own surface gust. Higher up that field runs low, so the estimate is
        # the faster of the wind at this height and the wind 500 m above it, which gusts mix down from.
        # (Tested against five winters of measured gusts at the Palisades sensor; see the testing page.)
        surface_gust = profile["wind_gusts_10m"] / 3.6 if "wind_gusts_10m" in profile else np.nan
        result["gust_ms"] = surface_gust if label == "base" else np.maximum(hourly["wind0"], hourly["wind500"])
        # Snow per mm of liquid at each temperature offset, for converting ensemble members.
        per_mm = np.column_stack([
            (lambda r: (r["snow_fraction"] * r["slr"] / 10.0).to_numpy())(
                snow_model.snowfall(shifted(hourly, delta), liquid, elev_m)) for delta in DELTAS_C])
        out[label] = {"hourly": result, "per_mm": per_mm, "elev_m": elev_m}
    out["_liquid_factor"] = (liquid / profile["precipitation"].where(profile["precipitation"] > 0)).fillna(1.0)
    out["_t2m"] = profile["temperature_2m"]
    return out


def member_snow(members: pd.DataFrame, parent: dict, label: str) -> pd.DataFrame:
    """Hourly snow (cm) per ensemble member, using the parent model's snow conversion.

    Each member's surface-temperature difference from the parent shifts the conversion.
    """
    precip = members.filter(regex=r"^precipitation")
    temps = members.filter(regex=r"^temperature_2m")
    index = precip.index.intersection(parent[label]["hourly"].index)
    rows = parent[label]["hourly"].index.get_indexer(index)
    per_mm = parent[label]["per_mm"][rows]
    factor = parent["_liquid_factor"].reindex(index).to_numpy()
    parent_t = parent["_t2m"].reindex(index).to_numpy()
    out = {}
    for column in precip.columns:
        suffix = column[len("precipitation"):]
        liquid = precip.loc[index, column].to_numpy() * factor
        t_column = f"temperature_2m{suffix}"
        delta = temps.loc[index, t_column].to_numpy() - parent_t if t_column in temps else np.zeros(len(index))
        delta = np.clip(np.nan_to_num(delta), DELTAS_C[0], DELTAS_C[-1])
        position = (delta - DELTAS_C[0]) / (DELTAS_C[1] - DELTAS_C[0])
        low = np.clip(np.floor(position).astype(int), 0, len(DELTAS_C) - 2)
        weight = position - low
        rate = per_mm[np.arange(len(index)), low] * (1 - weight) + per_mm[np.arange(len(index)), low + 1] * weight
        out[column] = liquid * rate
    return pd.DataFrame(out, index=index)


def window_sum(frame: pd.DataFrame, start: pd.Timestamp, hours: tuple) -> pd.Series:
    """Column sums over [start + hours[0], start + hours[1]); NaN for a column missing more than 10 %."""
    a, b = start + pd.Timedelta(hours=hours[0]), start + pd.Timedelta(hours=hours[1])
    piece = frame.loc[(frame.index >= a) & (frame.index < b)]
    expected = hours[1] - hours[0]
    return piece.sum().where(piece.notna().sum() >= 0.9 * expected)


SKI_DAY_START_H, SKI_DAY_END_H = 8, 16


def day_part(hourly: pd.DataFrame, summit: pd.DataFrame, day: pd.Timestamp, members: pd.DataFrame | None = None,
             recenter: bool = True, by_model: pd.DataFrame | None = None, *, tz: str,
             previous: dict | None = None) -> dict:
    """The ski day ``day``: snow from 4 pm the day before to 4 pm that day, split into overnight and daytime,
    with the powder score and the conditions during lift hours (8 am to 4 pm)."""
    def utc(hour: int, back_days: int = 0) -> pd.Timestamp:
        local = day - pd.Timedelta(days=back_days) + pd.Timedelta(hours=hour)
        return local.tz_localize(tz).tz_convert("UTC").tz_localize(None)

    start, opening, end = utc(SKI_DAY_END_H, back_days=1), utc(SKI_DAY_START_H), utc(SKI_DAY_END_H)
    piece = hourly.loc[(hourly.index > start) & (hourly.index <= end)]
    lifts = hourly.loc[(hourly.index > opening) & (hourly.index <= end)]
    out = {"snow_in": 0.0, "score": 0.0}
    if len(lifts) >= 6:
        def mean(column, scale=1.0, shift=0.0):
            value = lifts[column].mean()
            return None if not np.isfinite(value) else round(float(value) * scale + shift)

        gust = lifts["gust_ms"].max()
        out.update({"wind_mph": mean("wind_ms", MPH_PER_MS), "sky_pct": mean("cloud_pct"),
                    "wind_from_deg": _round(blend.mean_direction(lifts["wind_from_deg"]).reshape(1), -1)[0],
                    "gust_mph": None if not np.isfinite(gust) else round(float(gust) * MPH_PER_MS),
                    "temp_f": mean("temp_c", 1.8, 32.0),
                    "snowing_hours": int((lifts["snow_cm"].fillna(0.0) > 0.1).sum())})
    snow = piece["snow_cm"].fillna(0.0)
    if len(piece) < 20:
        return out
    night = float(snow[piece.index <= opening].sum())
    out.update({"night_in": round(night / CM_PER_IN, 1), "day_in": round((float(snow.sum()) - night) / CM_PER_IN, 1)})
    if by_model is not None:
        each = by_model.loc[(by_model.index > start) & (by_model.index <= end)]
        sums = each.sum().where(each.notna().sum() >= 20)
        out["models"] = {model: _round([value / CM_PER_IN])[0] for model, value in sums.items()}
    if members is not None and len(members.columns):
        window = members.loc[(members.index > start) & (members.index <= end)]
        totals = window.sum().where(window.notna().sum() >= 20)
        out["pm_in"] = spread(float(snow.sum()), totals, recenter)["pm_in"]
    liquid = piece["liquid_mm"].fillna(0.0)
    rain = liquid * (1 - piece["snow_fraction"].fillna(1.0))

    def powder_rating(fresh):
        if not previous or previous["snow_in"] <= 6:
            return round(fresh, 1)
        ridge = summit.loc[(summit.index > start) & (summit.index <= end), "wind_ms"]
        # Avoid treating a missing rain or temperature forecast as good conditions.
        valid = piece[["temp_c", "liquid_mm", "snow_fraction"]].notna().all(axis=1)
        if valid.sum() >= 20 and ridge.count() >= 20:
            return round(powder.with_leftovers(
                fresh, previous, piece["temp_c"].max() * 1.8 + 32, ridge.mean() * MPH_PER_MS, rain.sum()), 1)
        return round(fresh, 1)

    if snow.sum() < 0.25:
        out["score"] = powder_rating(0.0)
        return out
    slr = float((piece["slr"] * snow).sum() / snow.sum())
    half = len(piece) // 2
    first, second = piece.iloc[:half], piece.iloc[half:]

    def mean_slr(part):
        weight = part["snow_cm"].fillna(0.0)
        return float((part["slr"] * weight).sum() / weight.sum()) if weight.sum() > 0 else np.nan

    change = mean_slr(second) - mean_slr(first)
    last_snow = snow[snow > 0].index[-1]
    windy = summit.loc[(summit.index > start) & (summit.index <= last_snow + pd.Timedelta(hours=12)), "wind_ms"]
    part = powder.DayPart(snow_in=float(snow.sum() / CM_PER_IN), slr=slr,
                          slr_change=0.0 if np.isnan(change) else change,
                          ridge_wind_mph=float(windy.mean() * MPH_PER_MS) if len(windy) else 0.0,
                          rain_share=float(rain.sum() / liquid.sum()) if liquid.sum() > 0 else 0.0,
                          late_rain_mm=float(rain.iloc[-6:].sum()),
                          overnight_share=float(night / snow.sum()))
    fresh = powder.score(part)
    out.update({"snow_in": round(part.snow_in, 1), "slr": round(slr, 1), "slr_change": round(part.slr_change, 1),
                "ridge_wind_mph": round(part.ridge_wind_mph), "rain_share": round(part.rain_share, 2),
                "overnight_share": round(part.overnight_share, 2), "score": powder_rating(fresh)})
    return out


def spread(total_cm: float, members: pd.Series, recenter: bool) -> dict:
    """Range and exceedance chances from ensemble-member totals (cm).

    With ``recenter`` the members are scaled so their mean matches the blended total (the coarse
    global ensembles run drier than the blend); the scale is capped at 0.5 to 2.
    """
    values = members.dropna().to_numpy(dtype=float)
    empty = {"low_in": None, "high_in": None, "pm_in": None, "prob_6in": None, "prob_12in": None,
             "members": int(len(values))}
    if len(values) < blend.MIN_MEMBERS:
        return empty
    if recenter and np.isfinite(total_cm) and values.mean() > 0.25:
        values = values * np.clip(total_cm / values.mean(), 0.5, 2.0)
    low, high = np.percentile(values, [10, 90])
    if np.isfinite(total_cm):
        low, high = min(low, total_cm), max(high, total_cm)
    return {"low_in": round(float(low) / CM_PER_IN, 1), "high_in": round(float(high) / CM_PER_IN, 1),
            "pm_in": round(float(values.std()) / CM_PER_IN, 1),
            "prob_6in": round(float((values >= 6 * CM_PER_IN).mean()), 2),
            "prob_12in": round(float((values >= 12 * CM_PER_IN).mean()), 2), "members": int(len(values))}


# The networks other than SNOTEL that publish hourly readings, each read by its station's own id, and those among
# them whose readings are stamped in UTC already.
HOURLY_READERS = {"cdec": cdec, "bcasws": bcasws, "abrivers": abrivers}
UTC_SOURCES = {"bcasws"}


def observed(resort, now: pd.Timestamp, hours: pd.DatetimeIndex) -> dict | None:
    """What the resort's snow sensor has measured: the latest readings, three-day gains, and the hourly
    depth over the page's history window (settled depth, not board totals). None without a paired station.
    A sensor with no usable depth gauge reports water alone; the depth fields are then None."""
    if resort.station is None:
        return None
    station = ALL_STATIONS[resort.station]
    if station.source == "acis":
        return observed_daily(resort, station, now)
    start = (hours[0] - pd.Timedelta(hours=24 + snotel_offset_h(resort))).strftime("%Y-%m-%d")
    end = (now + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
    reader = HOURLY_READERS.get(station.source)
    try:
        frame = reader.hourly(station.triplet.split(":")[0], start, end, max_age_h=1.0) if reader \
            else snotel.hourly(station.triplet, start, end, max_age_h=1.0)
    except (RuntimeError, ValueError, KeyError, IndexError):
        return None
    frame = frame.reindex(columns=["depth_cm", "swe_mm", "tobs_c"])
    if not station.depth:
        frame["depth_cm"] = np.nan
    frame = frame.dropna(subset=["depth_cm", "swe_mm"], how="all")
    if frame.empty:
        return None
    if station.source not in UTC_SOURCES:
        frame.index = frame.index + pd.Timedelta(hours=snotel_offset_h(resort))   # station clock (standard time) to UTC
    frame = frame[frame.index <= now]
    last = frame.index[-1]

    def gain(column: str, hours: int) -> float | None:
        window = frame.loc[frame.index >= last - pd.Timedelta(hours=hours), column].dropna()
        # The readings must reach both ends of the window, or the gain is over some shorter time.
        slack = pd.Timedelta(hours=6)
        start = last - pd.Timedelta(hours=hours)
        if len(window) < 2 or window.index[0] > start + slack or window.index[-1] < last - slack:
            return None
        return float(window.iloc[-1] - window.iloc[0])

    def inches(value, per_inch: float, digits: int = 0):
        return None if value is None or not np.isfinite(value) else round(value / per_inch, digits)

    temp = frame["tobs_c"].dropna()
    # A depth sensor that has been silent for six hours is not a current reading.
    depth = frame["depth_cm"].dropna()
    depth = depth[depth.index >= last - pd.Timedelta(hours=6)]
    return {"station": station.name, "elevation_ft": int(round(station.elev_m / M_PER_FT, -1)),
            "as_of_utc": last.strftime("%Y-%m-%dT%H:00:00Z"),
            "depth_in": None if depth.empty else inches(float(depth.iloc[-1]), 2.54),
            "water_in": inches(None if frame["swe_mm"].dropna().empty else float(frame["swe_mm"].dropna().iloc[-1]),
                               MM_PER_IN, 1),
            "depth_gain_24h_in": inches(gain("depth_cm", 24), 2.54),
            "depth_gain_72h_in": inches(gain("depth_cm", 72), 2.54),
            "water_gain_24h_in": inches(gain("swe_mm", 24), MM_PER_IN, 1),
            "water_gain_72h_in": inches(gain("swe_mm", 72), MM_PER_IN, 1),
            "temp_f": None if temp.empty else round(float(temp.iloc[-1]) * 1.8 + 32),
            "depth_in_hourly": _round(frame["depth_cm"][~frame.index.duplicated()].reindex(hours) / 2.54, 0)}


def observed_daily(resort, station, now: pd.Timestamp) -> dict | None:
    """What a weather station's daily climate record and hourly observations say, for a mountain shown its readings.

    The record runs days behind, so its figures sit apart under ``daily`` with the day they are for, and the fields
    the page reads as current (depth, water, gains, hourly depth) stay empty. The temperature is the latest hourly
    one, with its own time. ``above_top_ft`` is how far the station stands above the top of the mountain, when it
    does. Either feed failing leaves only its own figures out; with neither, None."""
    today = (now - pd.Timedelta(hours=snotel_offset_h(resort))).normalize()
    daily = None
    try:
        frame = acis.daily(station.triplet.split(":")[0],
                           (today - pd.Timedelta(days=DAILY_RECORD_DAYS)).strftime("%Y-%m-%d"),
                           today.strftime("%Y-%m-%d"), max_age_h=3.0)
        daily = latest_daily(frame)
    except (RuntimeError, OSError, ValueError, KeyError, IndexError) as error:
        print(f"{station.name}: daily record FAILED {str(error)[:200]}", flush=True)
    temp_f = temp_at = None
    if station.nws:
        try:
            temps = nws.observations(station.nws)["temp_c"].dropna()
            temps = temps[(temps.index <= now + pd.Timedelta(hours=1)) &
                          (temps.index >= now - pd.Timedelta(hours=CURRENT_TEMP_H))]
            if not temps.empty:
                temp_f, temp_at = round(float(temps.iloc[-1]) * 1.8 + 32), temps.index[-1]
        except (RuntimeError, OSError, ValueError, KeyError) as error:
            print(f"{station.name}: hourly observations FAILED {str(error)[:200]}", flush=True)
    if daily is None and temp_f is None:
        return None
    above_ft = (station.elev_m - resort.summit_m) / M_PER_FT
    return {"station": station.name, "elevation_ft": int(round(station.elev_m / M_PER_FT, -1)),
            "above_top_ft": int(round(above_ft, -2)) if above_ft > 0 else None,
            "as_of_utc": temp_at.strftime("%Y-%m-%dT%H:%M:00Z") if temp_at is not None else None,
            "depth_in": None, "water_in": None, "depth_gain_24h_in": None, "depth_gain_72h_in": None,
            "water_gain_24h_in": None, "water_gain_72h_in": None, "temp_f": temp_f, "depth_in_hourly": None,
            "daily": daily}


def latest_daily(frame: pd.DataFrame) -> dict | None:
    """The latest day of a daily climate record, and the three days to it: snowfall, snow on the ground, and the
    water that fell (inches). A three-day total needs all three days."""
    day = acis.latest_day(frame)
    if day is None:
        return None
    days = frame.reindex(pd.date_range(day - pd.Timedelta(days=2), day, freq="D"))

    def one(column: str, digits: int):
        value = days[column].iloc[-1]
        per = CM_PER_IN if column.endswith("_cm") else MM_PER_IN
        return None if pd.isna(value) else round(float(value) / per, digits)

    def three(column: str, digits: int):
        per = CM_PER_IN if column.endswith("_cm") else MM_PER_IN
        return None if days[column].isna().any() else round(float(days[column].sum()) / per, digits)

    return {"date": day.strftime("%Y-%m-%d"), "depth_in": one("depth_cm", 0), "snowfall_in": one("snowfall_cm", 1),
            "snowfall_3d_in": three("snowfall_cm", 1), "water_in": one("prec_mm", 2),
            "water_3d_in": three("prec_mm", 2)}


def water_correction(resort, correction) -> str | None:
    """Which liquid correction the resort gets: its station's own curve, the one pooled over its region's
    stations, or none."""
    station = correcting_station(resort)
    if correction is None or station is None:
        return None
    return "station" if correction.fitted(station) else "pooled"


def snotel_offset_h(resort) -> int:
    """Hours the mountain's sensor clock runs behind UTC: its region's standard time."""
    return REGIONS[resort.region].std_offset_h


def _round(values, digits=1) -> list:
    return [None if not np.isfinite(v) else round(float(v), digits) for v in np.asarray(values, dtype=float)]


def resort_forecast(resort, snow_model: SnowModel, correction, now: pd.Timestamp, weights: dict) -> tuple:
    """Site payload and archive rows for one resort."""
    tz = REGIONS[resort.region].tz
    today = now.tz_localize("UTC").tz_convert(tz).tz_localize(None).normalize()
    # Asked for at the mountain's own place, or at the neighbour it shares its weather with: the second of a pair
    # asks for exactly what the first did, which the cache answers without another call.
    point = config.weather_point(resort)
    frames = openmeteo.forecast(point.lat, point.lon, point.summit_m, DET_MODELS,
                                forecast_variables(resort.region), days=DAYS,
                                past_days=HISTORY_DAYS + 1)
    models = {}
    for model, frame in frames.items():
        if frame["precipitation"].notna().sum() == 0:
            continue
        result = model_snow(frame, model, resort, snow_model, today, correction)
        if result:
            models[model] = result
    if not models:
        raise RuntimeError(f"no usable model for {resort.name}")
    ensembles = {}
    for system, parent in ENS_MODELS.items():
        if parent not in models:
            continue
        try:
            # At the height the models above were asked at: a member's surface temperature is compared with its
            # parent's, and the two only compare at one height.
            ensembles[system] = (openmeteo.ensemble(point.lat, point.lon, point.summit_m, system, ENSEMBLE_VARS,
                                                    days=DAYS), parent)
        except RuntimeError:
            continue
    hours = forecast_hours(today, tz, now)
    payload = {"key": resort.key, "name": resort.name, "lat": resort.lat, "lon": resort.lon,
               "region": resort.region, "tz": tz, "kind": resort.kind, "pass": resort.pass_group,
               "station": ALL_STATIONS[resort.station].name if resort.station else None,
               "weak_station_match": resort.weak_match, "station_corrects": correcting_station(resort) is not None,
               "water_correction": water_correction(resort, correction),
               "observed": observed(resort, now, hours), "elevations": {},
               "models": list(models)}
    archive = []
    # Keep the verification data separate from the forecast downloaded by phones.
    capture = resort.key in reports.MOUNTAINS and os.getenv("SNOW_HOURLY_STAGE")
    summit_blend = None
    for label, elev_m in resort.elevations().items():
        snow = pd.DataFrame({m: r[label]["hourly"]["snow_cm"] for m, r in models.items()}).reindex(hours)
        fields = {name: (functools.partial(blend.robust_mean, tz=tz) if name in ("snow_cm", "liquid_mm")
                         else blend.weighted_mean)(
            pd.DataFrame({m: r[label]["hourly"][name] for m, r in models.items()}).reindex(hours), weights)
            for name in ("snow_cm", "liquid_mm", "slr", "snow_fraction", "snow_level_m", "wind_ms", "temp_c",
                         "cloud_pct", "gust_ms")}
        blended = pd.DataFrame(fields)
        blended["wind_from_deg"] = blend.mean_direction(
            pd.DataFrame({m: r[label]["hourly"]["wind_from_deg"] for m, r in models.items()}).reindex(hours))
        if capture:
            future = snow.loc[now:].assign(blend=blended["snow_cm"])
            payload.setdefault("_verification", {})[label] = {
                "elevation_ft": round(elev_m / M_PER_FT),
                "snow_in": {m: _round(future[m] / CM_PER_IN, 4) for m in future}}
        if label == "summit":
            summit_blend = blended
        members = pd.concat([member_snow(frame, models[parent], label).add_prefix(f"{system}:")
                             for system, (frame, parent) in ensembles.items()], axis=1).reindex(hours) \
            if ensembles else pd.DataFrame(index=hours)
        windows = {}
        for name, span in WINDOWS.items():
            total = float(window_sum(blended[["snow_cm"]], now, span).iloc[0])
            recenter = span[1] <= DETERMINISTIC_DAYS * 24
            windows[name] = {"snow_in": _round([total / CM_PER_IN])[0],
                             **spread(total, window_sum(members, now, span), recenter)}
        daily = blend.local_day_totals(blended[["snow_cm", "liquid_mm"]], tz)
        by_model = blend.local_day_totals(snow, tz)
        member_days = blend.local_day_totals(members, tz) if len(members.columns) else pd.DataFrame()
        days = []
        for day in daily.index:
            lead = int((day - today).days)
            if not np.isfinite(daily.loc[day, "snow_cm"]):
                continue
            row = member_days.loc[day] if day in member_days.index else pd.Series(dtype=float)
            stats = spread(daily.loc[day, "snow_cm"], row, recenter=lead <= DETERMINISTIC_DAYS)
            previous = None
            if resort.kind == "resort" and days and days[-1]["lead_day"] == lead - 1:
                previous = days[-1]["powder"]
            entry = {"date": day.strftime("%Y-%m-%d"), "lead_day": lead,
                     "snow_in": _round([daily.loc[day, "snow_cm"] / CM_PER_IN])[0],
                     "liquid_in": _round([daily.loc[day, "liquid_mm"] / MM_PER_IN], 2)[0],
                     "low_in": stats["low_in"], "high_in": stats["high_in"], "pm_in": stats["pm_in"],
                     "prob_6in": stats["prob_6in"], "prob_12in": stats["prob_12in"],
                     "by_model": {m: _round([by_model.loc[day, m] / CM_PER_IN])[0] for m in by_model.columns},
                     "past": bool(day < today),
                     "powder": day_part(blended, summit_blend if summit_blend is not None else blended, day,
                                        members, recenter=lead <= DETERMINISTIC_DAYS, by_model=snow, tz=tz, previous=previous)}
            days.append(entry)
            for model in by_model.columns:
                archive.append({"resort": resort.key, "elevation": label, "date": entry["date"], "lead_day": lead,
                                "model": model, "snow_cm": _round([by_model.loc[day, model]], 2)[0]})
            archive.append({"resort": resort.key, "elevation": label, "date": entry["date"], "lead_day": lead,
                            "model": "blend", "snow_cm": _round([daily.loc[day, "snow_cm"]], 2)[0],
                            "liquid_mm": _round([daily.loc[day, "liquid_mm"]], 2)[0],
                            "low_in": stats["low_in"], "high_in": stats["high_in"],
                            "prob_6in": stats["prob_6in"], "prob_12in": stats["prob_12in"]})
        payload["elevations"][label] = {
            "elevation_ft": int(round(elev_m / M_PER_FT, -1)), "windows": windows, "days": days,
            "hourly": {"snow_in": _round(blended["snow_cm"] / CM_PER_IN, 2), "slr": _round(blended["slr"]),
                       "snow_level_ft": _round(blended["snow_level_m"] / M_PER_FT, -1),
                       "wind_mph": _round(blended["wind_ms"] * MPH_PER_MS, 0),
                       "wind_from_deg": _round(blended["wind_from_deg"], -1),
                       "gust_mph": _round(blended["gust_ms"] * MPH_PER_MS, 0),
                       "cloud_pct": _round(blended["cloud_pct"], 0),
                       "temp_f": _round(blended["temp_c"] * 1.8 + 32, 0)}}
    payload["hours_utc"] = [h.strftime("%Y-%m-%dT%H:00:00Z") for h in hours]
    return payload, archive


def add_season(resorts: list, now: pd.Timestamp, last: dict | None = None) -> dict:
    """Each mountain's snowpack against a usual year, and each sensor's curves by its name. A sensor network
    that cannot be reached leaves both out, unless ``last`` (the forecast published before this one) has them:
    a sensor's usual year changes once a day, so the last figures stand in until the network answers again."""
    try:
        normals = season.normals(now, [payload["key"] for payload in resorts])
    except (RuntimeError, OSError, ValueError, KeyError) as error:
        print(f"season: FAILED {error}", flush=True)
        normals = {}
    before = {payload["key"]: payload.get("season") for payload in (last or {}).get("resorts", [])}
    curves = {ALL_STATIONS[triplet].name: {measure: usual["curve"] for measure, usual in normal.items()}
              for triplet, normal in normals.items() if normal}
    for payload in resorts:
        station = RESORTS[payload["key"]].station
        if station and not normals.get(station):
            payload["season"] = before.get(payload["key"])
            name = ALL_STATIONS[station].name
            if name in (last or {}).get("season_curves", {}):
                curves[name] = last["season_curves"][name]
        else:
            payload["season"] = season.summary(payload["observed"], normals.get(station))
    return curves


def write_whole(path, document: dict) -> None:
    """Write a JSON file so a reader never sees half of it: to a temporary file beside it, then into place."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(document, separators=(",", ":")))
    os.replace(temporary, path)


def read_region(key: str) -> dict | None:
    """A region's published forecast, or None when it has not been built or its file cannot be read (it then
    counts as never built and is rebuilt)."""
    path = DATA / "forecast" / f"{key}.json"
    try:
        return json.loads(path.read_text()) if path.exists() else None
    except (ValueError, OSError) as error:
        print(f"{path.name}: unreadable, treated as not built ({error})", flush=True)
        return None


def read_legacy() -> dict | None:
    """The single forecast file every region used to share, where it is still published and readable."""
    path = DATA / "forecast.json"
    try:
        return json.loads(path.read_text()) if path.exists() else None
    except (ValueError, OSError):
        return None


def write_index() -> dict:
    """Every region and every mountain, and when each region's forecast was last published, in ``index.json``."""
    regions = {}
    fitted = set(load_corrections())
    for key, region in REGIONS.items():
        forecast = read_region(key)
        regions[key] = {"name": region.name, "tz": region.tz, "every_h": region.every_h,
                        "published_utc": forecast["published_utc"] if forecast else None}
    resorts = [{"key": r.key, "name": r.name, "region": r.region, "kind": r.kind, "pass": r.pass_group,
                "lat": r.lat, "lon": r.lon, "tz": REGIONS[r.region].tz,
                "station": ALL_STATIONS[r.station].name if r.station else None, "weak_station_match": r.weak_match,
                "station_corrects": correcting_station(r) is not None,
                # Corrected only where its region has a fitted correction (Seattle's sensors have none yet).
                "water_corrected": correcting_station(r) is not None and r.region in fitted}
               for r in RESORTS.values()]
    index = {"regions": regions, "resorts": resorts}
    write_whole(DATA / "index.json", index)
    drop_moved_forecasts()
    return index


def drop_moved_forecasts() -> list:
    """Remove the forecast file of any region this collector no longer builds. A region moved to another collector
    left its last file behind here, days old, and a phone that had not yet learned of the move read it from here
    and showed it as the forecast (the Tetons, 2026-11-27)."""
    folder, gone = DATA / "forecast", []
    for path in sorted(folder.glob("*.json")) if folder.is_dir() else []:
        if path.stem not in REGIONS:
            path.unlink()
            gone.append(path.stem)
    return gone


def write_home_forecast() -> dict | None:
    """The Tahoe and Eastern Sierra files as the single ``forecast.json`` the page and the reports still read, once
    both exist. It is stamped with the older of the two, so a stale half shows as stale."""
    parts = [read_region(key) for key in HOME_REGIONS]
    if not all(parts):
        return None
    forecast = {**parts[0], "generated_utc": min(p["generated_utc"] for p in parts),
                "published_utc": min(p["published_utc"] for p in parts),
                "usage": max(parts, key=lambda p: p["published_utc"])["usage"],
                "failed_resorts": [key for p in parts for key in p["failed_resorts"]],
                "resorts": [r for p in parts for r in p["resorts"]],
                "season_curves": {name: curve for p in parts for name, curve in p["season_curves"].items()}}
    write_whole(DATA / "forecast.json", forecast)
    return forecast


def last_slot(region, now: pd.Timestamp) -> pd.Timestamp:
    """The latest of the region's build hours (on its own clock) that has come, as a UTC time."""
    local = now.tz_localize("UTC").tz_convert(region.tz)
    slots = [local.normalize() + pd.Timedelta(days=day, hours=hour) for day in (-1, 0) for hour in region.at]
    return max(slot for slot in slots if slot <= local).tz_convert("UTC").tz_localize(None)


def failures_path():
    """Where the regions whose last build failed are kept: beside the ledger in the archive, which the collector
    publishes and starts each pass from, so the record outlasts the collector's own restart."""
    return DATA / "archive" / "failures.json"


def read_failures() -> dict:
    """Each region whose last build failed, with how many have failed in a row and when the last one did. A record
    that cannot be read counts as no failures, so a damaged file can only make a region be tried sooner."""
    path = failures_path()
    try:
        failures = json.loads(path.read_text()) if path.exists() else {}
    except (ValueError, OSError) as error:
        print(f"{path.name}: unreadable, treated as no failures ({error})", flush=True)
        return {}
    kept = {}
    for region, failure in (failures.items() if isinstance(failures, dict) else ()):
        try:
            retry_at(failure)
            kept[region] = failure
        except (KeyError, TypeError, ValueError):
            print(f"{path.name}: the entry for {region} cannot be read and is ignored", flush=True)
    return kept


def retry_at(failure: dict) -> pd.Timestamp:
    """When a region that failed may be tried again: half an hour after its first failure, doubling to four hours."""
    wait = min(RETRY_FIRST_MIN * 2 ** (failure["failures"] - 1), RETRY_CEILING_MIN)
    return pd.Timestamp(failure["utc"]).tz_localize(None) + pd.Timedelta(minutes=wait)


def record_failure(region: str, now: datetime | None = None) -> pd.Timestamp:
    """Note that ``region``'s build has just failed, and return when it may be tried again."""
    now = pd.Timestamp(now or datetime.now(timezone.utc)).tz_convert("UTC")
    failures = read_failures()
    failures[region] = {"failures": failures.get(region, {}).get("failures", 0) + 1, "utc": now.strftime(STAMP)}
    write_whole(failures_path(), failures)
    return retry_at(failures[region])


def clear_failure(region: str) -> None:
    """Forget ``region``'s failures once a build of it has worked."""
    failures = read_failures()
    if failures.pop(region, None) is not None:
        write_whole(failures_path(), failures)


def due(now: datetime | None = None) -> str | None:
    """The region most overdue for a new forecast: one not built since the latest of its build hours, the longest
    wait first; a region never built is the most overdue, and so is one whose forecast has not tried a mountain
    added since (one that was tried and failed waits for the next build hour). A region whose last build failed is
    passed over until its wait is up (see ``retry_at``), so the others that are due go first. None when nothing is
    due."""
    now = pd.Timestamp(now or datetime.now(timezone.utc)).tz_convert("UTC").tz_localize(None)
    late = {}
    failures = read_failures()
    for key, region in REGIONS.items():
        if key in failures and now < retry_at(failures[key]):
            continue
        forecast = read_region(key)
        tried = {payload["key"] for payload in (forecast or {}).get("resorts", [])} | set((forecast or {}).get("failed_resorts", []))
        if forecast is None or not {resort.key for resort in config.resorts_in(key)} <= tried:
            late[key] = float("inf")
            continue
        slot = last_slot(region, now)
        if pd.Timestamp(forecast["generated_utc"]).tz_localize(None) < slot:
            late[key] = (now - slot) / pd.Timedelta(hours=1)
    return max(late, key=late.get) if late else None


def refresh_season(now: datetime | None = None) -> dict | None:
    """Bring each published region's season figures and curves up to date from the snow sensors alone, then the
    merged forecast. The forecasts themselves, and the time they were made, are left as they are."""
    now = pd.Timestamp(now or datetime.now(timezone.utc)).tz_convert("UTC").tz_localize(None).floor("h")
    for key in REGIONS:
        forecast = read_region(key)
        if forecast:
            forecast["season_curves"] = add_season(forecast["resorts"], now, forecast)
            write_whole(DATA / "forecast" / f"{key}.json", forecast)
    return write_home_forecast()


# A sensor read that takes this long and comes back empty means its network is not answering.
SLOW_READ_S = 20


def mend(now: datetime | None = None) -> list[str]:
    """Fill in the sensor readings a published forecast went out without, because its sensor network could not be
    reached when it was built: the map draws the snow on the ground from them. Only mountains with a station and no
    readings are asked for, the forecast itself is left alone, and once a network is slow to say nothing its other
    sensors wait for the next try. Returns the regions whose files were rewritten."""
    now = pd.Timestamp(now or datetime.now(timezone.utc)).tz_convert("UTC").tz_localize(None).floor("h")
    mended, down = [], set()
    for key in REGIONS:
        forecast = read_region(key)
        found = False
        for payload in (forecast or {}).get("resorts", []):
            resort = RESORTS.get(payload["key"])
            if resort is None or resort.station is None:
                continue
            # A mountain given a station since its forecast was built is told so, or the page cannot find its season.
            named = ALL_STATIONS[resort.station].name
            if payload.get("station") != named or payload.get("weak_station_match") != resort.weak_match:
                payload["station"], payload["weak_station_match"] = named, resort.weak_match
                found = True
            if payload.get("observed") is not None or not payload.get("hours_utc"):
                continue
            source = ALL_STATIONS[resort.station].source
            if source in down:
                continue
            began = time.monotonic()
            hours = pd.DatetimeIndex(pd.to_datetime(payload["hours_utc"])).tz_convert("UTC").tz_localize(None)
            payload["observed"] = observed(resort, now, hours)
            if payload["observed"] is not None:
                found = True
            elif time.monotonic() - began > SLOW_READ_S:
                down.add(source)
        # The season figures are redrawn with each forecast. A file whose figures have no date, or are older than its
        # region's interval and an hour, is brought up to date here: one built before a change to how they are
        # reckoned, or whose next forecast is late.
        drawn = (forecast or {}).get("season_utc")
        late = forecast is not None and any(RESORTS.get(p["key"]) and RESORTS[p["key"]].station for p in forecast["resorts"]) and (
            drawn is None or (now - pd.Timestamp(drawn).tz_localize(None)) / pd.Timedelta(hours=1) > REGIONS[key].every_h + 1)
        if found or late:
            forecast["season_curves"] = add_season(forecast["resorts"], now, forecast)
            forecast["season_utc"] = now.strftime("%Y-%m-%dT%H:00:00Z")
            write_whole(DATA / "forecast" / f"{key}.json", forecast)
            mended.append(key)
    if mended:
        write_home_forecast()
    return mended


def run(region: str, now: datetime | None = None) -> dict:
    """Forecast one region's mountains and publish ``forecast/<region>.json``, the index, the merged forecast, and
    the region's archive file. If no mountain succeeds nothing is written."""
    now = pd.Timestamp(now or datetime.now(timezone.utc)).tz_convert("UTC").tz_localize(None).floor("h")
    first_request = len(cache.REQUESTS)
    snow_model, ratio_name = load_snow_model(region)
    corrections = load_corrections()
    weights = load_weights(region)
    resorts, archive, failed = [], [], []
    hourly = {}
    for resort in config.resorts_in(region):
        try:
            payload, rows = resort_forecast(resort, snow_model, corrections.get(resort.region), now, weights=weights)
            if "_verification" in payload:
                hourly[resort.key] = payload.pop("_verification")
            resorts.append(payload)
            archive.extend(rows)
            print(f"{resort.name}: {payload['elevations']['summit']['windows']['next72']}", flush=True)
        except Exception as error:
            # One mountain's odd reply (a missing field is a KeyError, a bad figure a ValueError) must not cost the
            # region its other mountains. The kind of error is printed so that a fault in the code still shows.
            failed.append(resort.key)
            print(f"{resort.name}: FAILED {type(error).__name__}: {error}", flush=True)
    stamp = now.to_pydatetime()
    ran = {**usage.of_run(cache.REQUESTS[first_request:]), "region": region}
    ledger_path = DATA / "archive" / "usage.json"
    if not resorts:
        usage.record(ran, stamp, ledger_path)      # what it asked for still counts against the allowance
        raise SystemExit(f"no resort forecast could be produced for {region}")
    season_curves = add_season(resorts, now, read_region(region) or read_legacy())
    forecast = {"generated_utc": now.strftime("%Y-%m-%dT%H:00:00Z"),
                "published_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "season_utc": now.strftime("%Y-%m-%dT%H:00:00Z"),
                "snow_ratio_model": ratio_name,
                "rain_snow_split": {"kind": snow_model.phase_kind, "params": snow_model.phase_params},
                "bias_corrected": "tahoe" in corrections, "deterministic_days": DETERMINISTIC_DAYS,
                "failed_resorts": failed, "powder_formula": powder.FORMULA, "resorts": resorts,
                "season_curves": season_curves,
                "usage": usage.summary(usage.record(ran, stamp, ledger_path), stamp)}
    write_whole(DATA / "forecast" / f"{region}.json", forecast)
    clear_failure(region)
    write_index()
    write_home_forecast()
    folder = DATA / "archive" / now.strftime("%Y/%m")
    folder.mkdir(parents=True, exist_ok=True)
    # Compact archive for grading: forecasts for today onward, as columns and rows.
    upcoming = [row for row in archive if row["lead_day"] >= 0]
    columns = list(dict.fromkeys(key for row in upcoming for key in row))
    (folder / f"{now.strftime('%d_%H')}z_{region}.json").write_text(json.dumps(
        {"generated_utc": forecast["generated_utc"], "columns": columns,
         "rows": [[row.get(column) for column in columns] for row in upcoming]}, separators=(",", ":")))
    if hourly:
        hour_ends = pd.date_range(now, periods=DAYS * 24, freq="h")
        write_whole(Path(os.environ["SNOW_HOURLY_STAGE"]), {
            "generated_utc": forecast["generated_utc"], "region": region,
            "hour_ends_utc": hour_ends.strftime("%Y-%m-%dT%H:00:00Z").tolist(), "resorts": hourly})
    return forecast
