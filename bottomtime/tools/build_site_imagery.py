#!/usr/bin/env python3
"""Satellite pictures of the catalog's destinations, for the site guides.

One picture per destination, cut from Sentinel-2 cloudless 2016 by EOX IT Services GmbH (contains modified Copernicus
Sentinel data 2016), which is released under CC BY 4.0: https://cloudless.eox.at
Later years of that mosaic are non-commercial only, so this stays on the 2016 layer.

Each picture is laid out the way the app's chart is (longitude and latitude both linear), so a site is found in it by
simple proportion. sat/index.json holds each picture's box.

Usage: python3 tools/build_site_imagery.py            (from bottomtime/, needs Pillow and numpy)
"""
import io, json, math, os, sys, time, urllib.request
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TILES = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'
Z = 13            # about 19 m to a pixel at these latitudes
PAD = 0.035       # degrees of sea kept round the outermost sites
MAXPX = 2600      # longest side of a picture


def merc_y(lat, n):
    r = math.radians(lat)
    return (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n


def tile(z, x, y, cache):
    p = os.path.join(cache, f'{z}_{x}_{y}.jpg')
    if not os.path.exists(p):
        req = urllib.request.Request(TILES.format(z=z, x=x, y=y), headers={'User-Agent': 'dive-site-imagery-build/1.0'})
        with urllib.request.urlopen(req, timeout=40) as r:
            data = r.read()
        with open(p, 'wb') as f:
            f.write(data)
        time.sleep(0.05)
    return Image.open(p).convert('RGB')


def build(key, lon0, lat0, lon1, lat1, cache):
    n = 2 ** Z
    fx0, fx1 = (lon0 + 180) / 360 * n, (lon1 + 180) / 360 * n
    fy0, fy1 = merc_y(lat1, n), merc_y(lat0, n)          # top, bottom
    tx0, tx1, ty0, ty1 = int(fx0), int(fx1), int(fy0), int(fy1)
    mosaic = Image.new('RGB', ((tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256))
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            mosaic.paste(tile(Z, tx, ty, cache), ((tx - tx0) * 256, (ty - ty0) * 256))
    a = np.asarray(mosaic)
    w = int(round((fx1 - fx0) * 256))
    h = int(round(w * (lat1 - lat0) / (lon1 - lon0)))       # the chart's own proportions
    cols = np.clip(((fx0 - tx0) * 256 + (np.arange(w) + .5) * (fx1 - fx0) * 256 / w).astype(int), 0, a.shape[1] - 1)
    lats = lat1 - (np.arange(h) + .5) * (lat1 - lat0) / h
    rows = np.clip(np.array([(merc_y(la, n) - ty0) * 256 for la in lats]).astype(int), 0, a.shape[0] - 1)
    out = Image.fromarray(a[rows][:, cols])
    if max(out.size) > MAXPX:
        k = MAXPX / max(out.size)
        out = out.resize((round(out.size[0] * k), round(out.size[1] * k)), Image.LANCZOS)
    os.makedirs(os.path.join(ROOT, 'sat'), exist_ok=True)
    out.save(os.path.join(ROOT, 'sat', key + '.jpg'), quality=72, optimize=True, progressive=True)
    return {'lon0': round(lon0, 5), 'lat0': round(lat0, 5), 'lon1': round(lon1, 5), 'lat1': round(lat1, 5), 'w': out.size[0], 'h': out.size[1]}


def main():
    cache = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '.tilecache')
    os.makedirs(cache, exist_ok=True)
    sites = json.load(open(os.path.join(ROOT, 'sites.json')))['sites']
    index = {}
    for key in sorted({s['region'] for s in sites}):
        pts = [s for s in sites if s['region'] == key]
        lon0, lon1 = min(s['lon'] for s in pts) - PAD, max(s['lon'] for s in pts) + PAD
        lat0, lat1 = min(s['lat'] for s in pts) - PAD, max(s['lat'] for s in pts) + PAD
        index[key] = build(key, lon0, lat0, lon1, lat1, cache)
        print(key, index[key])
    json.dump({'credit': 'Sentinel-2 cloudless 2016 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016)',
               'creditUrl': 'https://cloudless.eox.at', 'license': 'CC BY 4.0', 'licenseUrl': 'https://creativecommons.org/licenses/by/4.0/',
               'regions': index}, open(os.path.join(ROOT, 'sat', 'index.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
