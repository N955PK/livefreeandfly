"""Build Snow's offline lift layer from https://tiles.openskimap.org/geojson/lifts.geojson.

Run python tools/build_lift_maps.py /path/to/lifts.geojson from snow/.
OpenSkiMap and OpenStreetMap contributors, ODbL 1.0. See data/lifts.md.
"""
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tahoe_snow.config import ALL_RESORTS, ROOT


def simplify(points):
    """Keep bends, dropping intermediate towers within four meters of a straight line."""
    if len(points) <= 2:
        return points
    a, b = points[0], points[-1]
    dx, dy = b[0] - a[0], b[1] - a[1]
    error, i = max((abs(dx * (y - a[1]) - dy * (x - a[0])), i)
                   for i, (x, y) in enumerate(points))
    if error <= 4 * math.hypot(dx, dy):
        return [a, b]
    return simplify(points[:i + 1])[:-1] + simplify(points[i:])


def build(path):
    areas = json.loads((ROOT / "tools/lift_areas.json").read_text())
    targets = defaultdict(list)
    for key, names in areas.items():
        for name in names:
            targets[name].append(ALL_RESORTS[key])
    routes = defaultdict(dict)
    # The published GeoJSON has one feature per line. Skip unrelated regions before decoding.
    with open(path, encoding="utf8") as source:
        for line in source:
            if not line.startswith('{"geometry"') or ('"CA"' not in line and '"US"' not in line):
                continue
            feature = json.loads(line.strip().rstrip(","))
            p = feature["properties"]
            if p["status"] != "operating" or feature["geometry"]["type"] != "LineString":
                continue
            names = {a["properties"]["name"] for a in p["skiAreas"]}
            if p["name"] == "Base to Base Gondola" and "Palisades Tahoe Alpine Meadows" in names:
                names.add("Palisades Tahoe Olympic Valley")
            for name in names:
                for r in targets.get(name, []):
                    # Local meters east and south. Disambiguate identically named ski areas.
                    scale = 111195 * math.cos(math.radians(r.lat))
                    pts = [(round((lon-r.lon)*scale), round((r.lat-lat)*111195))
                           for lon, lat, *_ in feature["geometry"]["coordinates"]]
                    if not pts or max(math.hypot(*pt) for pt in pts) > 14000 or pts[0] == pts[-1]:
                        continue
                    coords = [v for pt in simplify(pts) for v in pt]
                    label = p["name"] or ("Magic Carpet" if p["liftType"] == "magic_carpet" else "")
                    routes[r.key][p["id"]] = [label, p["ref"] or "", coords]
    if set(routes) != set(areas):
        raise ValueError(f"Missing routes: {set(areas) - set(routes)}")
    return {k: sorted(rows.values()) for k, rows in sorted(routes.items())}


if __name__ == "__main__":
    data = build(sys.argv[1])
    (ROOT / "data/lifts.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(len(data), "resorts,", sum(map(len, data.values())), "routes")
