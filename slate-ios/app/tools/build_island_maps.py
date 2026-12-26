"""Build Explore overlays from OSM France's central-america extracts.
Run with Python, osmium and shapely: python tools/build_island_maps.py /path/to/pbfs
Inputs from https://download.openstreetmap.fr/extracts/central-america/
Derived database © OpenStreetMap contributors, ODbL 1.0.
"""
import json
import sys
from pathlib import Path
from collections import defaultdict
import osmium
from shapely.geometry import LineString, box
from shapely.ops import linemerge

ROOT = Path(__file__).resolve().parents[1]
ROADS = {
    'major': 'motorway trunk primary secondary',
    'local': 'tertiary residential unclassified living_street road',
    'access': 'service track',
}
TYPES = {road: kind for kind, roads in ROADS.items() for road in roads.split()}
PLACES = {'city': 'town', 'town': 'town', 'village': 'village', 'hamlet': 'village',
          'suburb': 'district', 'neighbourhood': 'district'}


def coastline(lines, bounds):
    """Join OSM ways into closed rings for the globe's shared fill and stroke.
    Keep every vertex, encoded as offsets in millionths of a degree.
    """
    rings = []
    for ring in linemerge(lines).geoms:
        if not ring.is_ring:
            raise ValueError(f'Incomplete coastline at {ring.coords[0]}')
        x = y = 0
        steps = []
        for lon, lat in ring.coords:
            u = round((lon - bounds[0]) * 1e6)
            v = round((lat - bounds[1]) * 1e6)
            steps.append(f'{u-x} {v-y}')
            x, y = u, v
        rings.append('M' + steps[0] + 'l' + ' '.join(steps[1:]) + 'z')
    return ''.join(rings)


def build(source, island, bounds):
    area = box(*bounds)
    paths = defaultdict(list)
    labels = set()
    shores = []
    for item in osmium.FileProcessor(str(source)).with_locations():
        tags = item.tags
        name = tags.get('name', '')
        kind = PLACES.get(tags.get('place'))
        natural = tags.get('natural')
        if natural == 'beach':
            kind = 'beach'
        elif tags.get('amenity') == 'parking' and tags.get('access') not in ('private', 'no', 'customers'):
            kind, name = 'parking', 'P'
        elif tags.get('tourism') in ('viewpoint', 'attraction', 'museum') or tags.get('man_made') == 'lighthouse':
            kind = 'landmark'
        if item.is_node():
            if not kind or not name:
                continue
            x, y = item.location.lon, item.location.lat
        elif item.is_way():
            road = TYPES.get(tags.get('highway', '').removesuffix('_link'))
            if tags.get('access') in ('private', 'no') or tags.get('service') in ('driveway', 'parking_aisle'):
                road = None
            layer = road or (natural if natural in ('reef', 'coastline') else None)
            if not layer and not (kind and name):
                continue
            pts = [(n.lon, n.lat) for n in item.nodes if n.location.valid()]
            if len(pts) < 2 or len(pts) != len(item.nodes):
                continue
            line = LineString(pts)
            if not area.intersects(line):
                continue
            if layer == "coastline":
                shores.append(line)
            elif layer:
                # Integer 1/100000 degrees, relative to island origin.
                coords = line.simplify(.000025 if road else .00001).coords
                paths[layer].append([v for x,y in coords for v in
                                     (round((x-bounds[0])*1e5), round((y-bounds[1])*1e5))])
            if not kind or not name:
                continue
            x, y = line.centroid.coords[0]
        else:
            continue
        if bounds[0] <= x <= bounds[2] and bounds[1] <= y <= bounds[3]:
            labels.add((kind, name, round(x,5), round(y,5)))
    print(island, {k:len(v) for k,v in paths.items()}, len(labels))
    assert paths['major'] and paths['local'] and labels
    data = dict(bounds=bounds, coastline=coastline(shores, bounds), paths=paths, labels=sorted(labels))
    (ROOT / f'{island}.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',',':'))+'\n')


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    build(folder/'curacao.osm.pbf', 'curacao', [-69.21, 11.95, -68.6, 12.42])
    build(folder/'caribbean.osm.pbf', 'bonaire', [-68.46, 11.99, -68.17, 12.34])
