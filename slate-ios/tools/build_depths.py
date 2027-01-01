"""Make offline contour bands from local NOAA rasters. See MAPS.md."""
from pathlib import Path
import sys, json, math
import numpy as np
import contourpy
from shapely import LineString
from scipy.ndimage import gaussian_filter
import rasterio
from rasterio.windows import from_bounds
from rasterio.enums import Resampling

root = Path(__file__).resolve().parents[1]
src = Path(sys.argv[1])
out = root/'app/atlas'
out.mkdir(exist_ok=True)
regions = json.loads((root/'app/maps/index.json').read_text())
index = []
packed = bytearray()
# Separate files keep iOS from decoding the entire ocean at once.
def build(kind, bounds, z, levels, precision):
    west,south,east,north=bounds
    h,w=z.shape
    if not np.isfinite(z).any() or np.nanmin(z)>-levels[0]: return
    # Only soften subcell stair steps. Missing measurements remain masked.
    g=contourpy.contour_generator(x=np.linspace(west,east,w),y=np.linspace(north,south,h),
        z=gaussian_filter(z,.65),fill_type='OuterOffset')
    data=bytearray()
    for depth in levels:
        parts, offsets=g.filled(-15000,-depth)
        block=bytearray()
        for poly, stops in zip(parts,offsets):
            for a,b in zip(stops,stops[1:]):
                line=LineString(poly[a:b]).simplify(precision*.15,preserve_topology=False)
                if line.is_empty or line.length<precision*3: continue
                xy=np.rint((np.asarray(line.coords)-[west,south])/precision*16).astype('<u2')
                if len(xy)<4: continue
                block.extend(len(xy).to_bytes(4,'little'))
                block.extend(xy.tobytes())
        if block:
            data.extend(depth.to_bytes(4,'little'))
            data.extend(len(block).to_bytes(4,'little'))
            data.extend(block)
    if data:
        index.append([len(packed),len(data),kind,*bounds,precision/16])
        packed.extend(data)

def sample(ds,bounds,nx,ny,step):
    w,s,e,n=bounds
    window=from_bounds(w-step/2,s-step/2,e+step/2,n+step/2,ds.transform)
    a=ds.read(1,window=window,out_shape=(ny+1,nx+1),resampling=Resampling.bilinear,
              masked=True,out_dtype="float32",boundless=True).filled(np.nan)
    return a

# Neighboring windows include the same outermost sample.
with rasterio.open(src/'global.tif') as ds:
    world=ds.read(1,masked=True).filled(np.nan)
    world=np.pad(world,((0,1),(0,0)),mode='edge')
    world=np.pad(world,((0,0),(0,1)),mode='wrap')
    for y in range(-90,90,10):
        for x in range(-180,180,10):
            i,j=(80-y)*60,(x+180)*60
            z=world[i:i+601,j:j+601]
            build(0,[x+1/120,y-1/120,x+10+1/120,y+10-1/120],z,[100,500,1000,2000,4000],1/60)
        print(y,len(index),flush=True)
    del world

# One-degree tiles around directory destinations, including adjacent islands.
keys=set()
for w,s,e,n in regions.values():
    for x in range(math.floor(w-.33),math.ceil(e+.33)):
        for y in range(math.floor(s-.33),math.ceil(n+.33)):
            keys.add((x,y))
for x,y in sorted(keys):
    file=src/('%s%02dW%03d.tif'%('N' if y>=0 else 'S',abs((y//15+1)*15),-(x//15)*15))
    with rasterio.open(file) as ds:
        bounds=[x,y,x+1,y+1]
        build(1,bounds,sample(ds,bounds,240,240,1/240),[50,100,200,500,1000,2000],1/240)
for path in sorted(src.glob('ncei19*.tif')):
    with rasterio.open(path) as ds:
        x,y=round(ds.bounds.left*4)/4,round(ds.bounds.bottom*4)/4
        # Reduce 1/9 arc-second tiles to 1/3 arc-second spacing for the map.
        bounds=[x,y,x+.25,y+.25]
        z=sample(ds,bounds,2700,2700,1/10800)
        build(2,bounds,z,[10,20,30,40,60,100,200,500],1/10800)
        print(path,flush=True)
with rasterio.open(src/'socal_1as_-119_33.tif') as ds:
    bounds=[-118.75,33.25,-118.125,33.625]
    z=sample(ds,bounds,2250,1350,1/3600)
    build(2,bounds,z,[10,20,30,40,60,100,200,500],1/3600)
(out/'depths.bin').write_bytes(json.dumps(index,separators=(',',':')).encode()+b'\n'+packed)
