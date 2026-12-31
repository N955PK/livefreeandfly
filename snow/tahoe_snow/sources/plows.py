"""Latest snow removal equipment positions from the Caltrans QuickMap Snow Plows layer."""

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

URL = "https://quickmap.dot.ca.gov/data/v2_snow_plow.kml"
PACIFIC = ZoneInfo("America/Los_Angeles")


def parse(xml: bytes) -> list[dict]:
    """Keep the report time, never the download time. Discard vehicle IDs and all markup."""
    document = ElementTree.fromstring(xml).find("{*}Document")
    if document is None:
        raise ValueError("Expected a QuickMap KML document")
    marks = document.findall(".//{*}Placemark")
    positions = []
    for mark in marks:
        coords = mark.findtext("{*}Point/{*}coordinates") or ""
        text = " ".join(re.sub(r"<[^>]*>", " ", mark.findtext("{*}description") or "").split())
        stamp = re.search(r"Last updated: (\d+/\d+/\d{4} \d+:\d+\s*[ap]m)", text, re.I)
        route = re.search(r"Plow is near: Route (\d+[A-Z]?)\b", text)
        heading = re.search(r"Heading: ((?:North|South|East|West)(?: (?:North|South|East|West)){0,2})", text)
        if not stamp:
            continue
        try:
            lon, lat = map(float, coords.split(",")[:2])
            when = datetime.strptime(re.sub(r" ([ap]m)$", r"\1", stamp[1], flags=re.I), "%m/%d/%Y %I:%M%p").replace(tzinfo=PACIFIC)
        except ValueError:
            continue
        if 32 <= lat <= 43 and -125 <= lon <= -113:
            positions.append({"lat": round(lat, 5), "lon": round(lon, 5), "at": int(when.timestamp()),
                              "route": route[1] if route else "", "heading": heading[1] if heading else ""})
    if marks and not positions:
        raise ValueError("No readable plow locations")
    return positions


def main(path: Path) -> None:
    with urlopen(URL, timeout=15) as response:
        plows = parse(response.read())
    payload = {"updated": datetime.now(timezone.utc).isoformat(), "plows": plows}
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    temp.replace(path)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
