"""A running record of the resorts' own snow reports beside what the forecast had for the same day.

For the mountains whose resort publishes a report in its feed, each new report (one a morning, sometimes a second
when the resort revises it) appends one line per mountain: the snow the resort measured at its base, mid-mountain and
summit stakes (base depth, the last 24, 48 and 72 hours, since the lifts closed), how the resort describes the surface,
how much of the mountain is open and groomed, which subjects its written report raises (wind holds, delays,
avalanche work, powder, rain and so on), and the forecast's own figures for that ski day at each elevation.
After a few storms this shows where the forecast and the status run high or low against what the resort reported.

The report's words are the resort's own writing and are not kept: only the measurements and the subjects it raises.
Standard library only.
python -m tahoe_snow.reports reports.jsonl [lifts_folder]
"""
import json
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from tahoe_snow.config import ALL_REGIONS, ALL_RESORTS

FEED = "https://mtnpowder.com/feed?resortId={id}"
FORECAST = "https://raw.githubusercontent.com/N955PK/livefreeandfly/snow-data/forecast.json"
# Numeric sources are the same public feeds used by the app. The other
# reports already arrive in the collector's lift files. Never refetch them.
DIRECT = {"palisades": 61, "alpine": 61, "mammoth": 60, "june": 59,
          "solitude": 65, "deervalley": 49, "sugarbush": 70, "steamboat": 6,
          "winterpark": 5, "abasin": 93, "schweitzer": 168, "bluemountain": 3}
LOCAL_FILES = {
    "boyne.json": "snoqualmie alpental sundayriver sugarloaf loon",
    "killington.json": "killington pico",
    "independents.json": ("alta snowbird brighton snowbasin powdermountain jacksonhole targhee copper "
                           "aspen highlands buttermilk snowmass telluride bigsky sunvalley hoodmeadows timberline "
                           "bogusbasin discovery arcticvalley lakelouise sunshine marmot sunpeaks silverstar "
                           "whitewater fernie montsainteanne lemassif"),
}
MOUNTAINS = set(DIRECT).union(*(keys.split() for keys in LOCAL_FILES.values()))
AREAS = {"base": "BaseArea", "mid": "MidMountainArea", "summit": "SummitArea"}
SPECIAL = {"alpine": {"base": "Station4", "mid": "Station5", "summit": "Station6"},
           "alta": {"mid": "BaseArea"}}  # the Collins plot is the resort-wide report
# Fixed local readings, in contrast to the feed revision timestamp. See docs/stake-verification.md.
CUTOFF = {"palisades": 5, "alpine": 5, "alpental": 5, "snoqualmie": 5, "steamboat": 5}
# Match known plots by name too, so a feed changing locations cannot silently inherit a height.
PLOTS = {("alpental", "Alpental"): 3100, ("alpental", "Alpental Mid"): 4350,
         ("alpental", "Alpental Top"): 5470, ("steamboat", "Mid-Mountain"): 9080,
         ("alta", "Mountain"): 9662, ("jacksonhole", "Mid-Mountain"): 8180}


def local_zone(key):
    return ZoneInfo(ALL_REGIONS[ALL_RESORTS[key].region].tz)


# What a stake reports, as (field in this record, field in the feed).
STAKE = (("base_in", "BaseIn"), ("last24_in", "Last24HoursIn"), ("last48_in", "Last48HoursIn"),
         ("last72_in", "Last72HoursIn"), ("since_close_in", "SinceLiftsClosedIn"))
COUNTS = (("open_lifts", "TotalOpenLifts"), ("lifts", "TotalLifts"), ("open_trails", "TotalOpenTrails"),
          ("trails", "TotalTrails"), ("groomed", "GroomedTrails"))
# Subjects a written report can raise, each by the words that give it away.
SUBJECTS = {
    "wind": r"\bwind(s|y)?\b|\bgust",
    "wind_hold": r"wind hold|on hold|holds? due to wind",
    "delay": r"delay|late opening|open(ing)? late",
    "avalanche_work": r"avalanche|patrol (is|are|will be) (working|doing)|mitigation|control work",
    "powder": r"\bpowder|\bpow\b|fresh snow|new snow",
    "rain": r"\brain|\bwet\b|\bslush",
    "firm": r"\bfirm\b|\bicy\b|hardpack|refroz",
    "visibility": r"visibility|whiteout|flat light|\bfog",
    "closed": r"\bclosed\b|closure|will not (open|operate)",
    "early_season": r"early[- ]season|low snow|thin cover",
}


def number(value) -> float | None:
    """A feed figure as a number; the feed writes "--" (and sometimes nothing) where it has none."""
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def plain(html: str | None) -> str:
    """The feed's rich text as plain words."""
    text = re.sub(r"<[^>]+>", " ", html or "")
    return re.sub(r"\s+", " ", text.replace("&nbsp;", " ").replace("&amp;", "&")).strip()


def subjects(text: str) -> list[str]:
    """The subjects from SUBJECTS that the text raises, in SUBJECTS' order."""
    lowered = text.lower()
    return [name for name, pattern in SUBJECTS.items() if re.search(pattern, lowered)]


def stakes(report: dict, names: dict) -> dict:
    """Each elevation's stake readings; an elevation whose stake reports nothing at all is left out."""
    out = {}
    for level, name in names.items():
        area = report.get(name) or {}
        found = {field: number(area.get(source)) for field, source in STAKE}
        found = {field: value for field, value in found.items() if value is not None}
        if found:
            out[level] = found
    return out


def forecast_for(forecast: dict, key: str, day: str) -> dict:
    """The forecast's ski day ``day`` at each elevation: total, overnight and daytime snow, and the lift-hours wind."""
    resort = next((r for r in forecast.get("resorts", []) if r["key"] == key), None)
    out = {}
    for level, part in ((resort or {}).get("elevations") or {}).items():
        found = next((d for d in part.get("days", []) if d.get("date") == day), None)
        if found is None:
            continue
        powder = found.get("powder") or {}
        figures = {"snow_in": found.get("snow_in"), "night_in": powder.get("night_in"), "day_in": powder.get("day_in"),
                   "wind_mph": powder.get("wind_mph"), "gust_mph": powder.get("gust_mph"), "temp_f": powder.get("temp_f")}
        out[level] = {name: value for name, value in figures.items() if value is not None}
    return out


# https://blog.palisadestahoe.com/operations/how-we-report-snow
# The stake labels in the feed give the elevations. LastUpdate is a revision
# timestamp, never a substitute for a resort's measurement cutoff.
def measurement(key: str, report: dict, day: str) -> dict:
    plots = {}
    for level, field in SPECIAL.get(key, AREAS).items():
        name = (report.get(field) or {}).get("Name")
        if not name or name == "--":
            continue
        match = re.search(r"el[.]?\s*([\d,]+)'", name)
        plots[level] = {"name": name, "elevation_ft": int(match[1].replace(",", "")) if match else PLOTS.get((key, name))}
    zone = local_zone(key)
    result = {"timezone": zone.key, "plots": plots, "start_utc": None, "end_utc": None}
    if key in CUTOFF:
        end = datetime.fromisoformat(day).replace(hour=CUTOFF[key], tzinfo=zone)
        start = end - timedelta(days=1)
    elif key == "alta":
        # Alta's reader preserves the measured dated_at field. Take one
        # fixed morning reading per day, never a later rolling total.
        end = datetime.fromisoformat(report["LastUpdate"]).astimezone(zone)
        if (end.hour, end.minute, end.second, end.microsecond) != (4, 0, 0, 0):
            return result
        start = end.astimezone(timezone.utc) - timedelta(hours=24)
    else:
        return result
    for field, t in (("start_utc", start), ("end_utc", end)):
        result[field] = t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return result


def row(key: str, feed: dict, forecast: dict, now: datetime) -> dict | None:
    """One mountain's line, or None when its feed carries no dated report."""
    report = feed.get("SnowReport") or {}
    stamp = report.get("LastUpdate")
    if not stamp:
        return None
    try:
        posted = datetime.fromisoformat(stamp)
        if posted.tzinfo is None:
            return None
        day = posted.astimezone(local_zone(key)).date().isoformat()
    except ValueError:
        return None
    words = " ".join(plain(report.get(name)) for name in ("Report", "Alert", "LiftNotification", "News"))
    out = {"utc": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "resort": key, "report": stamp, "day": day,
           "surface": None if report.get("BaseConditions") in (None, "", "N/A", "--") else report["BaseConditions"],
           "status": feed.get("OperatingStatus"), "stakes": stakes(report, SPECIAL.get(key, AREAS)),
           "measurement": measurement(key, report, day),
           "season_in": number(report.get("SeasonTotalIn")), "storm_in": number(report.get("StormTotalIn")),
           "subjects": subjects(words), "forecast": forecast_for(forecast, key, day),
           "forecast_utc": forecast.get("published_utc") or forecast.get("generated_utc")}
    # The two Washington pages switch to overnight telemetry at 5 p.m.
    if key in ("alpental", "snoqualmie") and posted.astimezone(local_zone(key)).hour >= 17:
        out["measurement"]["end_utc"] = out["measurement"]["start_utc"] = None
    out.update({field: number(report.get(source)) for field, source in COUNTS})
    return out


def seen(path: str) -> set:
    """The (mountain, report time) pairs already in the record."""
    try:
        with open(path) as handle:
            return {(line["resort"], line["report"]) for line in map(json.loads, filter(str.strip, handle))}
    except FileNotFoundError:
        return set()


def get(url: str) -> dict:
    request = urllib.request.Request(url, headers={"User-Agent": "sierra-snow"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def cached_feeds(folder):
    for filename, keys in LOCAL_FILES.items():
        try:
            data = json.loads((folder / filename).read_text())["resorts"]
        except (OSError, ValueError, KeyError) as exc:
            print(f"Skipping {filename}: {exc}")
            continue
        for key in keys.split():
            if key in data:
                yield key, data[key]


def main(path: str, folder=None) -> int:
    now, have = datetime.now(timezone.utc), seen(path)
    feeds = dict(cached_feeds(Path(folder))) if folder else {}
    for feed_id in set(DIRECT.values()):
        try:
            data = get(FEED.format(id=feed_id))
        except (OSError, ValueError) as exc:
            print(f"Skipping feed {feed_id}: {exc}")
            continue
        feeds.update({key: data for key, source in DIRECT.items() if source == feed_id})
    try:
        forecast = get(FORECAST)
    except (OSError, ValueError):
        forecast = {}  # Stake scoring reads the archived run, independent of this snapshot.
    found = []
    for key, feed in feeds.items():
        try:
            line = row(key, feed, forecast, now)
            if line and line["stakes"] and (key, line["report"]) not in have:
                found.append(line)
        except (ValueError, TypeError, AttributeError, KeyError) as exc:
            print(f"Skipping {key}: {exc}")
    with open(path, "a") as handle:
        for line in found:
            handle.write(json.dumps(line, separators=(",", ":")) + "\n")
    print(f"{len(found)} new reports recorded: {', '.join(line['resort'] for line in found) or 'none'}")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
