"""Build the offline Explore maps with osmium-tool, Python osmium and Shapely 2.
Run: python tools/build_island_maps.py /path/to/pbfs
Download the latest extracts as <source>.osm.pbf, without the -latest suffix.
https://download.openstreetmap.fr/extracts/ (central-america, europe/portugal,
north-america/mexico, north-america/us-west/california and oceania).
Belize and Hawaii: https://download.geofabrik.de/ (central-america and north-america/us).
Derived database © OpenStreetMap contributors, ODbL 1.0.
"""
import subprocess
import tempfile
import json
import sys
from pathlib import Path
from collections import defaultdict
import osmium
from shapely.geometry import LineString, box
from shapely.geometry.polygon import orient
from shapely.ops import linemerge, polygonize, unary_union

ROOT = Path(__file__).resolve().parents[1] / 'maps'
# Catalog areas sharing a coastline use one file. Adjacent boxes must not overlap.
# OSM France extracts except Belize and Hawaii (Geofabrik).
AREAS = {
    'curacao': ('curacao', [-69.21, 11.95, -68.6, 12.42]),
    'bonaire': ('caribbean', [-68.46, 11.99, -68.17, 12.34]),
    'grand-cayman': ('cayman_islands', [-81.46, 19.2, -81.04, 19.43]),
    'monterey': ('monterey', [-122.04, 36.41, -121.81, 36.69]),
    'catalina': ('los_angeles', [-118.66, 33.27, -118.24, 33.53]),
    'cozumel': ('quintana_roo', [-87.07, 20.22, -86.68, 20.63]),
    'tahiti': ('polynesie', [-149.67, -17.92, -149.1, -17.46]),
    'maui': ('hawaii', [-156.75, 20.50, -155.94, 21.06]),
    'hawaii-island': ('hawaii', [-156.12, 18.88, -154.77, 20.32]),
    'belize': ('belize', [-88.16, 16.33, -87.37, 18.06]),
    'flores': ('azores', [-31.31, 39.36, -31.1, 39.55]),
    'central-azores': ('azores', [-28.88, 38.34, -27.73, 38.79]),
    'terceira': ('azores', [-27.46, 38.6, -27.01, 38.84]),
    'graciosa': ('azores', [-28.11, 38.99, -27.91, 39.14]),
    'sao-miguel': ('azores', [-25.9, 37.65, -25.08, 37.96]),
    'santa-maria': ('azores', [-25.24, 36.89, -24.67, 37.32]),
}

ROADS = {
    'major': 'motorway trunk primary secondary',
    'local': 'tertiary residential unclassified living_street road',
    'access': 'service track',
}
TYPES = {road: kind for kind, roads in ROADS.items() for road in roads.split()}
PLACES = {'city': 'town', 'town': 'town', 'village': 'village', 'hamlet': 'village',
          'suburb': 'district', 'neighbourhood': 'district'}


def land_rings(lines, bounds):
    """OSM coastline follows the shore with land on the left. Close mainland
    sections along the map boundary without drawing a line across a bay."""
    area = box(*bounds)
    merged = linemerge(lines, directed=True)
    cuts, edges = [], set()
    for line in getattr(merged, 'geoms', [merged]):
        if line.is_ring and area.contains(line):
            yield line
            continue
        clipped = line.intersection(area)
        if clipped.geom_type == 'MultiLineString':
            clipped = linemerge(clipped, directed=True)
        for part in getattr(clipped, 'geoms', [clipped]):
            if part.is_empty or part.geom_type != 'LineString':
                continue
            if part.is_ring:
                yield part
                continue
            if not area.boundary.covers(part.boundary):
                raise ValueError(f'Incomplete coastline at {part.bounds}')
            cuts.append(part)
            edges.add(tuple(part.coords[:2]))
    if cuts:
        for face in polygonize(unary_union([area.boundary, *cuts])):
            ring = orient(face).exterior
            if any(edge in edges for edge in zip(ring.coords, list(ring.coords)[1:])):
                yield ring


def coastline(lines, bounds):
    """Join OSM ways into closed rings for the globe's shared fill and stroke.
    Keep every vertex, encoded as offsets in millionths of a degree.
    """
    rings = []
    for ring in land_rings(lines, bounds):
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
    keys = osmium.filter.KeyFilter('highway', 'natural', 'amenity', 'place', 'tourism', 'man_made')
    for item in osmium.FileProcessor(str(source)).with_locations().with_filter(keys):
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
                clipped = line if area.contains(line) else line.intersection(area)
                for part in getattr(clipped, 'geoms', [clipped]):
                    if part.geom_type != 'LineString' or part.is_empty:
                        continue
                    coords = part.simplify(.000025 if road else .00001).coords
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
    assert shores and paths and labels
    data = dict(bounds=bounds, coastline=coastline(shores, bounds), paths=paths, labels=sorted(labels))
    (ROOT / f'{island}.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',',':'))+'\n')


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    ROOT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for key, (source, bounds) in AREAS.items():
            clip = Path(tmp) / (key + '.osm.pbf')
            subprocess.run(['osmium', 'extract', '-b', ','.join(map(str, bounds)),
                            folder / (source + '.osm.pbf'), '-o', clip], check=True)
            build(clip, key, bounds)
    index = {key: bounds for key, (_, bounds) in AREAS.items()}
    (ROOT / 'index.json').write_text(json.dumps(index, indent=2) + '\n')
