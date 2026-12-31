"""Run with the GeoNames cities500.zip from https://download.geonames.org/export/dump/
GeoNames CC BY 4.0. Keep populated places in each terrain box, largest first.
"""
import json
import math
import sys
from pathlib import Path
from zipfile import ZipFile

DATA = Path(__file__).resolve().parents[1] / "data"


def towns(meta, places):
    lon_scale = math.cos(math.radians((meta["lat_s"] + meta["lat_n"]) / 2))
    # Spread labels across the region instead of using all the slots on city suburbs.
    seen = set()
    result = []
    for _, name, lat, lon in places:
        if not (meta["lat_s"] <= lat <= meta["lat_n"] and meta["lon_w"] <= lon <= meta["lon_e"]):
            continue
        cell = (round(lat * 20), round(lon * 20 * lon_scale))
        if cell not in seen:
            seen.add(cell)
            result.append([name, round(lat, 4), round(lon, 4)])
    return result


if __name__ == "__main__":
    places = []
    with ZipFile(sys.argv[1]) as archive, archive.open("cities500.txt") as source:
        for row in source:
            fields = row.decode().split("\t")
            if fields[8] in {"CA", "US"} and fields[7] != "PPLX":
                places.append((int(fields[14]), fields[1], float(fields[4]), float(fields[5])))
    places.sort(reverse=True)
    catalog = {path.stem: towns(json.loads(path.read_text()), places)
               for path in sorted(DATA.glob("terrain*.json"))}
    (DATA / "towns.json").write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n")
