"""Replay published forecasts against resort stakes, using only complete measurement windows."""
import gzip
import json
import math
import sys
from bisect import bisect_right
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

LEADS = (1, 2, 3, 5, 7)


def archive(root, stage):
    """Called only after snow-data was pushed. Preserve the time it became available."""
    run = json.loads(stage.read_text())
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    run["published_utc"] = stamp
    folder = root / "hourly" / stamp[:7]
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{stamp.replace(':', '-')}_{run['region']}.json.gz"
    data = json.dumps(run, allow_nan=False, separators=(",", ":")).encode()
    path.write_bytes(gzip.compress(data, mtime=0))


def relay(root, stage):
    """Keep a rolling week for the main collector to copy into permanent history every six hours."""
    archive(root, stage)
    cutoff = (datetime.now(timezone.utc) - timedelta(days=7)).date().isoformat()
    for path in (root / "hourly").glob("*/*.json.gz"):
        if path.name[:10] < cutoff:
            path.unlink()


def read_run(path):
    with gzip.open(path, "rt") as handle:
        return json.load(handle)


def valid(x):
    return x is not None and math.isfinite(x) and x >= 0


def matches(report, run, lead):
    window = report["measurement"]
    start, end = window["start_utc"], window["end_utc"]
    # Open-Meteo precipitation is for the preceding hour. Include the
    # hour ending at the reading and exclude the one ending at the prior reading.
    t, finish = datetime.fromisoformat(start), datetime.fromisoformat(end)
    hours = {stamp: i for i, stamp in enumerate(run["hour_ends_utc"])}
    indices = []
    while t < finish:
        t += timedelta(hours=1)
        stamp = t.strftime("%Y-%m-%dT%H:%M:%SZ")
        if stamp not in hours:
            return
        indices.append(hours[stamp])
    key = report["resort"]
    for level, stake in report["stakes"].items():
        obs = stake.get("last24_in")
        part = run["resorts"][key].get(level)
        plot = window["plots"].get(level)
        if not part or not valid(obs) or not plot or plot["elevation_ft"] is None:
            continue
        for model, values in part["snow_in"].items():
            if len(values) != len(hours) or not all(valid(values[i]) for i in indices):
                continue
            total = round(sum(values[i] for i in indices), 4)
            yield {"resort": key, "day": report["day"], "level": level, "model": model,
                   "lead_days": lead, "published_utc": run["published_utc"], "report": report["report"],
                   "start_utc": start, "end_utc": end, "stake_ft": plot["elevation_ft"],
                   "forecast_ft": part["elevation_ft"], "actual_in": obs, "forecast_in": total}


def replay(root, reports):
    latest = {}
    for row in reports:
        end = row.get("measurement", {}).get("end_utc")
        if not end or datetime.fromisoformat(row["report"]) < datetime.fromisoformat(end):
            continue
        key = row["resort"], row["day"]
        if key not in latest or datetime.fromisoformat(row["report"]) >= datetime.fromisoformat(latest[key]["report"]):
            latest[key] = row
    # Only the timestamps and resort lists stay in memory for the whole season.
    runs = defaultdict(list)
    load = lru_cache(maxsize=64)(read_run)
    for path in sorted((root / "hourly").glob("*/*.json.gz"), reverse=True):
        run = load(path)
        for key in run["resorts"]:
            runs[key].append((datetime.fromisoformat(run["published_utc"]), path))
    for series in runs.values():
        series.sort()
    for key, day in sorted(latest, key=lambda k: (k[1], k[0])):
        row = latest[key, day]
        end = datetime.fromisoformat(row["measurement"]["end_utc"])
        for lead in LEADS:
            cutoff = min(end - timedelta(days=lead), datetime.fromisoformat(row["measurement"]["start_utc"]))
            i = bisect_right(runs[key], cutoff, key=lambda item: item[0])
            if i:
                published, path = runs[key][i - 1]
                # Do not count a stale run under a shorter lead.
                if cutoff - published < timedelta(days=1):
                    yield from matches(row, load(path), lead)


def score(root, path):
    groups = defaultdict(list)
    with path.open() as source:
        rows = list(replay(root, map(json.loads, filter(str.strip, source))))
    for r in rows:
        # Group winters by the year in which the ski season ends.
        winter = int(r["day"][:4]) + (r["day"][5:7] >= "07")
        groups[winter, r["resort"], r["level"], r["lead_days"], r["model"]].append(r)
    summary = []
    for (winter, key, level, lead, model), sample in sorted(groups.items()):
        errors = [x["forecast_in"] - x["actual_in"] for x in sample]
        snowy = [abs(e) for e, x in zip(errors, sample) if x["actual_in"] > 0]
        summary.append({"season_end_year": winter, "resort": key, "level": level, "lead_days": lead, "model": model,
                        "days": len(errors), "snowy_days": len(snowy),
                        "mae_in": round(sum(map(abs, errors)) / len(errors), 3),
                        "bias_in": round(sum(errors) / len(errors), 3),
                        "snowy_mae_in": round(sum(snowy) / len(snowy), 3) if snowy else None})
    (root / "stake-matches.jsonl").write_text("".join(json.dumps(x) + "\n" for x in rows))
    (root / "stake-scores.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    action, folder, source = sys.argv[1:]
    {"archive": archive, "relay": relay, "score": score}[action](Path(folder), Path(source))
