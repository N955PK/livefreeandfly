#!/usr/bin/env python3
"""Close-in coastlines for the catalog's destinations, and where to show each site so that it lies in the water.

The world chart (land.txt, coast.txt) is too coarse for a reef-side dive site: an island a few miles across is a handful
of points, and sites drawn on it land on the beach or inland. This cuts the true coastline round each destination from
OpenStreetMap's land polygons (ODbL, (c) OpenStreetMap contributors; https://osmdata.openstreetmap.de/data/land-polygons.html)
and writes:

  shore.txt                                one line per destination: key, its box in chart units, and the land as a path
  data/dive-sites/pilot/offshore.json      for a site whose published position is on land or on the waterline, a position
                                           just off the nearest shore to draw it at (the published one is kept as it is)

Usage: python3 tools/build_site_shores.py /path/to/land-polygons-split-4326/land_polygons     (needs shapely)
"""
import json, math, os, struct, sys
from shapely.geometry import Polygon, Point, box
from shapely.ops import unary_union, nearest_points

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PAD = 0.12          # degrees of chart kept round the outermost sites
TOL = 0.00010       # simplification, about 11 m
NEAR = 0.00055      # a site this close to the shore (about 60 m) is drawn off it
OFF = 0.0011        # how far off the shore it is drawn, about 120 m
UNIT = 2000         # path units to a chart unit (a chart unit is 1/20 of a degree)


def polygons(base, boxes):
    """Rings of every land polygon that touches one of the boxes, straight from the shapefile."""
    out = {k: [] for k in boxes}
    with open(base + '.shx', 'rb') as x, open(base + '.shp', 'rb') as s:
        x.seek(100)
        idx = x.read()
        for i in range(0, len(idx), 8):
            off = struct.unpack('>i', idx[i:i + 4])[0] * 2
            s.seek(off + 8)
            head = s.read(44)
            kind, x0, y0, x1, y1, nparts, npts = struct.unpack('<i4d2i', head)
            if kind != 5:
                continue
            hit = [k for k, b in boxes.items() if x0 <= b[2] and x1 >= b[0] and y0 <= b[3] and y1 >= b[1]]
            if not hit:
                continue
            parts = struct.unpack('<%di' % nparts, s.read(4 * nparts)) + (npts,)
            pts = struct.unpack('<%dd' % (2 * npts), s.read(16 * npts))
            rings = [[(pts[2 * j], pts[2 * j + 1]) for j in range(parts[p], parts[p + 1])] for p in range(nparts)]
            poly = Polygon(rings[0], rings[1:]) if len(rings[0]) >= 4 else None
            if poly is None:
                continue
            if not poly.is_valid:
                poly = poly.buffer(0)
            for k in hit:
                out[k].append(poly)
    return out


def path(geom, lon0, lat1):
    """Land as one path, in UNITths of a chart unit from the box's top left, drawn with relative moves."""
    d = []
    for g in getattr(geom, 'geoms', [geom]):
        if g.geom_type != 'Polygon':
            continue
        for ring in [g.exterior] + list(g.interiors):
            pts = [(round((lon - lon0) * 20 * UNIT), round((lat1 - lat) * 20 * UNIT)) for lon, lat in ring.coords]
            cur, seg = pts[0], ['M%d %dl' % pts[0]]
            steps = []
            for p in pts[1:]:
                if p != cur:
                    steps.append('%d %d' % (p[0] - cur[0], p[1] - cur[1]))
                    cur = p
            if len(steps) >= 3:
                d.append(seg[0] + ' '.join(steps) + 'z')
    return ''.join(d)


def main():
    base = sys.argv[1]
    cat = json.load(open(os.path.join(ROOT, 'sites.json')))
    boxes = {}
    for s in cat['sites']:
        b = boxes.setdefault(s['region'], [180, 90, -180, -90])
        b[0], b[1], b[2], b[3] = min(b[0], s['lon']), min(b[1], s['lat']), max(b[2], s['lon']), max(b[3], s['lat'])
    boxes = {k: (b[0] - PAD, b[1] - PAD, b[2] + PAD, b[3] + PAD) for k, b in boxes.items()}
    land = polygons(base, boxes)
    lines, moved = [], {}
    for k in sorted(boxes):
        b = boxes[k]
        whole = unary_union(land[k]).intersection(box(*b))
        shown = whole.simplify(TOL, preserve_topology=True)
        x0, y0, x1, y1 = (b[0] + 180) * 20, (84 - b[3]) * 20, (b[2] + 180) * 20, (84 - b[1]) * 20
        lines.append('%s\t%.3f,%.3f,%.3f,%.3f\t%s' % (k, x0, y0, x1, y1, path(shown, b[0], b[3])))
        n = 0
        for s in cat['sites']:
            if s['region'] != k:
                continue
            p = Point(s['lon'], s['lat'])
            inside = shown.contains(p)
            if not inside and shown.distance(p) > NEAR:
                continue
            q = nearest_points(shown.boundary, p)[0]
            dx, dy = (q.x - p.x, q.y - p.y) if inside else (p.x - q.x, p.y - q.y)
            m = math.hypot(dx, dy)
            if m < 1e-9:          # exactly on the line: step straight away from the land
                c = shown.centroid
                dx, dy = q.x - c.x, q.y - c.y
                m = math.hypot(dx, dy) or 1
            for step in (1, 2, 4, 8):
                t = Point(q.x + dx / m * OFF * step, q.y + dy / m * OFF * step)
                if not shown.contains(t) and shown.distance(t) > NEAR * .8:
                    moved[s['id']] = [round(t.y, 5), round(t.x, 5)]
                    n += 1
                    break
        print(k, 'land rings', len(getattr(shown, 'geoms', [shown])), 'path', len(lines[-1]), 'sites drawn offshore', n,
              'of', sum(1 for s in cat['sites'] if s['region'] == k))
    open(os.path.join(ROOT, 'shore.txt'), 'w').write('\n'.join(lines) + '\n')
    json.dump(moved, open(os.path.join(ROOT, 'data/dive-sites/pilot/offshore.json'), 'w'), indent=0, sort_keys=True)


if __name__ == '__main__':
    main()
