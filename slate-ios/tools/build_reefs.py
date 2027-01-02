"""Build offline reef contours from Allen Coral Atlas and Dutch Navy grids.
Supply each ZIP followed by its matching Navy GeoTIFF. See MAPS.md for limits and licensing.
"""
import json
from pathlib import Path
import struct
import sys
from zipfile import ZipFile

import contourpy
import numpy as np
import rasterio
from rasterio.vrt import WarpedVRT
from rasterio.windows import Window
from scipy import ndimage as nd
from shapely import LineString

ROOT = Path(__file__).resolve().parents[1]
TILE = 512
HALO = 48
LEVELS = (5, 10, 15)
DEEP = (20, 30, 40, 60, 100)


def shallows(cm):
    # Sentinel estimates continue into optically deep water. Only follow
    # continuous shallows starting along a substantial nodata (land) patch.
    valid = (cm > 0) & (cm < 2500)
    land = nd.binary_opening(cm == 0, iterations=3)
    near = nd.binary_dilation(land, iterations=5)
    seeds = near & valid & (cm <= 500)
    if not seeds.any():
        return None
    # Allow broad flats but stop at the first steep drop. Never grow across
    # missing pixels or through a deeper band to reach another shallow patch.
    water = seeds
    for limit, steps in [(600, 25), (1100, 7), (1600, 4), (2000, 2)]:
        water = nd.binary_dilation(water, iterations=steps, mask=valid & (cm <= limit))
    # Generalize isolated pixel noise only within the supported area.
    z = np.where(water, cm, 0).astype('float32')
    weights = nd.gaussian_filter(water.astype('float32'), .85)
    depth = nd.gaussian_filter(z, .85) / np.maximum(weights, .001) / 100
    depth[~water | (weights < .4)] = np.nan
    return depth


def pack(lines, closed):
    out = bytearray()
    for pts in lines:
        line = LineString(pts).simplify(.35, preserve_topology=False)
        if line.is_empty or line.length < (4 if closed else 6):
            continue
        xy = np.rint(np.asarray(line.coords)*16).astype('<u2')
        if len(xy) < (4 if closed else 2):
            continue
        out.extend(struct.pack('<I',len(xy)))
        out.extend(xy.tobytes())
    return out


def geometry(depth, deep=False):
    h,w = depth.shape
    g = contourpy.contour_generator(x=np.arange(w), y=np.arange(h-1,-1,-1),
                                   z=depth, fill_type='OuterOffset',corner_mask=False)
    data=bytearray()
    if deep:
        # Only trace actual crossings. Missing soundings and the edge of
        # the satellite mask must never become contours.
        for level in DEEP:
            block = pack(g.lines(level), False)
            if block:
                data.extend(struct.pack('<II', (1 << 31) | level, len(block)))
                data.extend(block)
        return data
    for low,high in zip((0, *LEVELS), LEVELS):
        polygons, offsets = g.filled(low,high)
        rings = (p[a:b] for p,ends in zip(polygons,offsets) for a,b in zip(ends,ends[1:]))
        # Filled band edges include missing-data boundaries. Only draw and
        # label actual isolines, which may be open at the edge of the survey.
        for flag, block in [(0,pack(rings,True)), (1<<31,pack(g.lines(high),False))]:
            if block:
                data.extend(struct.pack('<II',flag|high,len(block)))
                data.extend(block)
    return data


def add(path, navy, index, payload):
    with ZipFile(path) as archive:
        tif, = [n for n in archive.namelist() if n.endswith('/bathymetry_0.tif')]
    with rasterio.open(f'zip://{path.resolve()}!{tif}') as ds, rasterio.open(navy) as src:
        if src.crs.to_epsg() != 32619 or src.res != (20, 20) or src.nodata is None:
            raise ValueError('Expected Caribbean South 20 m UTM 19N data with nodata')
        with WarpedVRT(src, crs=ds.crs, transform=ds.transform, width=ds.width,
                       height=ds.height, dtype='float32', nodata=np.nan,
                       resampling=rasterio.enums.Resampling.bilinear, tolerance=.01) as grid:
            build_tiles(ds, grid, index, payload)


def build_tiles(ds, grid, index, payload):
    initial = len(payload)
    step=ds.res[0]
    if (ds.crs.to_epsg()!=4326 or ds.nodata!=0 or ds.count!=1
            or abs(step-10/111319.49)>1e-9 or ds.res[1]!=step
            or ds.transform.b or ds.transform.d or ds.transform.e>=0):
        raise ValueError('Check grid, units, and nodata before converting this export')
    raw=ds.read(1)
    if raw.max()>=2500 or raw.min()<0:
        raise ValueError('Expected positive composite depths in centimeters')
    for y in range(0,ds.height-1,TILE):
        for x in range(0,ds.width-1,TILE):
            a,b=max(0,y-HALO),max(0,x-HALO)
            cm=raw[a:y+TILE+1+HALO,b:x+TILE+1+HALO]
            h, width = min(TILE+1, ds.height-y), min(TILE+1, ds.width-x)
            deep = -grid.read(1, window=Window(x, y, width, h))
            data = bytearray()
            if (cm == 0).any() and cm.any():
                z = shallows(cm)
                if z is not None:
                    z = z[y-a:y-a+h, x-b:x-b+width]
                    # Keep the shallow and deep sources independent. Stop
                    # survey lines where a shallow band already exists.
                    deep[z <= LEVELS[-1]] = np.nan
                    if np.isfinite(z).any():
                        data.extend(geometry(z))
            if (deep <= DEEP[-1]).any() and (deep >= DEEP[0]).any():
                data.extend(geometry(deep, deep=True))
            if data:
                w,n=ds.xy(y,x)
                e,s=ds.xy(y+h-1,x+width-1)
                index.append([len(payload),len(data),3,w,s,e,n,step/16])
                payload.extend(data)
    if len(payload) == initial:
        raise ValueError('No usable contours')


if __name__=='__main__':
    index,payload=[],bytearray()
    if len(sys.argv) != 5:
        raise SystemExit('Supply Bonaire.zip Bonaire.tif Curacao.zip Curacao.tif')
    for path, navy in zip(sys.argv[1::2], sys.argv[2::2]):
        start = len(payload)
        add(Path(path), navy, index, payload)
        print(Path(path).name, len(payload)-start, flush=True)
    (ROOT/'app/atlas/reefs.bin').write_bytes(json.dumps(index,separators=(',',':')).encode()+b'\n'+payload)
