"""Build lakes.json with pyshp 3 and shapely 2.
Pass four public domain ZIPs in order:
https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_lakes.zip
https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_lakes_north_america.zip
https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_lakes_europe.zip
https://www2.census.gov/geo/tiger/TIGER2024/AREAWATER/tl_2024_16017_areawater.zip
"""
import json
import sys
from pathlib import Path

import shapefile
from shapely.geometry import shape
from shapely.geometry.polygon import orient
from shapely.ops import unary_union


def polygons(g):
    if g.geom_type == 'Polygon':
        if not g.is_empty:
            yield orient(g)
    elif hasattr(g, 'geoms'):
        for child in g.geoms:
            yield from polygons(child)


def encode(g, scale):
    # Same SVG delta encoding and origin as the coast and world charts.
    paths = []
    for poly in polygons(g):
        for ring in [poly.exterior, *poly.interiors]:
            points = [(round((x+180)*scale), round((84-y)*scale)) for x,y in ring.coords[:-1]]
            steps = [f'{x-u} {y-v}' for (u,v),(x,y) in zip(points,points[1:]) if (u,v)!=(x,y)]
            if len(steps)>=3:
                paths.append('M%d %dl' % points[0] + ' '.join(steps).replace(' -','-') + 'z')
    return ''.join(paths)


def build(world, america, europe, county):
    lakes = []
    with shapefile.Reader(county) as data:
        parts = []
        for item in data.iterShapeRecords():
            r = item.record
            if r.AWATER < 10000 or not r.FULLNAME:
                continue
            name = r.FULLNAME.replace('Lk','Lake').replace(' Riv',' River')
            if name == 'Pend Oreille River':
                name = 'Lake Pend Oreille'
            parts.append((name, shape(item.shape).buffer(0)))
    # Dissolve internal Census boundaries between adjoining bays and the lake.
    detailed = unary_union([g for _,g in parts])
    for g in polygons(detailed):
        name = max(parts, key=lambda p: g.intersection(p[1]).area)[0]
        lakes.append((name, g.simplify(.00005)))
    for filename in (world, america, europe):
        with shapefile.Reader(filename) as data:
            for item in data.iterShapeRecords():
                g = shape(item.shape).buffer(0)
                if g.is_empty or detailed.intersects(g):
                    continue
                lakes.append((item.record['name'] or '',g))
    rows, globe = [], []
    for name,g in sorted(lakes,key=lambda t:-t[1].area):
        path = encode(g,100000)
        if not path:
            continue
        p = g.representative_point()
        rows.append(dict(name=name,bounds=[round(x,5) for x in g.bounds],
                         lon=round(p.x,5),lat=round(p.y,5),d=path))
        if g.area>.015:
            globe.append(encode(g.simplify(.012),200))
    print(len(rows),'water bodies,',sum(bool(r['name']) for r in rows),'named')
    target = Path(__file__).resolve().parents[1]/'lakes.json'
    target.write_text(json.dumps(dict(globe=''.join(globe),lakes=rows),separators=(',',':'),ensure_ascii=False)+'\n')


if __name__ == '__main__':
    build(*sys.argv[1:])
