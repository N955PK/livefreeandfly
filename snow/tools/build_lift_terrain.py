"""Sample public Mapzen Terrain Tiles for Snow's lift maps. Run from snow/ after build_lift_maps.py."""
import json
import math
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tahoe_snow.config import ALL_RESORTS, ROOT

SIZE = 96
CACHE = ROOT / ".cache/lift-tiles"


def tile(key):
    z, x, y = key
    path = CACHE / f"{z}-{x}-{y}.png"
    if not path.exists():
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
        subprocess.run(["curl", "--retry", "2", "-fsSL", "--max-time", "25", url, "-o", str(path)], check=True)
    return path


def plan(key, routes):
    resort = ALL_RESORTS[key]
    pts = np.array([v for _, _, p in routes for v in p]).reshape(-1, 2)
    center = (pts.max(axis=0) + pts.min(axis=0)) / 2
    radius = max(550, math.ceil(np.linalg.norm(pts-center, axis=1).max() * 1.17))
    span = np.linspace(-radius, radius, SIZE)
    lon = resort.lon + (center[0]+span)/(111195*math.cos(math.radians(resort.lat)))
    lat = resort.lat - (center[1]+span)/111195
    z = 12 if radius >= 1500 else 13
    x = (lon+180)/360 * 2**z
    y = (1-np.arcsinh(np.tan(np.radians(lat)))/np.pi) * 2**(z-1)
    return [*center, radius], z, x, y


def keys(z, x, y):
    for i in range(int(x[0]), int(x[-1])+1):
        for j in range(int(y[0]), int(y[-1])+1):
            yield z, i, j


def sample(z, x, y):
    data = np.zeros(((int(y[-1])-int(y[0])+1)*256, (int(x[-1])-int(x[0])+1)*256))
    for k in keys(z, x, y):
        _, i, j = k
        u, v = (i-int(x[0]))*256, (j-int(y[0]))*256
        rgb = np.asarray(Image.open(tile(k)), dtype=float)
        data[v:v+256,u:u+256] = rgb[:,:,0]*256 + rgb[:,:,1] + rgb[:,:,2]/256 - 32768
    return map_coordinates(data, np.meshgrid((y-int(y[0]))*256-.5, (x-int(x[0]))*256-.5, indexing="ij"), order=1, mode="nearest")


if __name__ == "__main__":
    CACHE.mkdir(parents=True, exist_ok=True)
    plans = {k: plan(k, lines) for k, lines in json.loads((ROOT/"data/lifts.json").read_text()).items()}
    tiles = sorted({t for _, z, x, y in plans.values() for t in keys(z,x,y)})
    print(len(tiles), "tiles", flush=True)
    with ThreadPoolExecutor(max_workers=5) as pool:
        for i, path in enumerate(pool.map(tile, tiles)):
            if i % 100 == 0:
                print(i, path.name, flush=True)
    header, payload = {}, bytearray()
    for key, (bounds,z,x,y) in plans.items():
        grid = sample(z,x,y)
        low, high = math.floor(grid.min()), math.ceil(grid.max())
        header[key] = [len(payload), *bounds, low, high]
        payload.extend(np.rint((grid-low)*255/max(1,high-low)).astype("uint8").tobytes())
    meta = json.dumps([SIZE, header], separators=(",", ":")).encode()
    (ROOT/"data/lift-terrain.bin").write_bytes(meta+b"\n"+payload)
