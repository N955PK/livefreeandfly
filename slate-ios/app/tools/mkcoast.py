# The full-detail coastline, cut into 5-degree tiles. Each line:  tx,ty <tab> path data
# Coordinates are in 1/1000 degree from (lon -180, lat 84). Each tile's polygons are clipped a little outside the tile, so the
# edges the clipping makes fall outside what the tile shows.
import json,sys
U=1000;LAT0=84;LAT1=-58;T=5*U;M=U//10;W=360*U;H=(LAT0-LAT1)*U
def half(p,axis,lim,keep_less):
    out=[];n=len(p)
    if not n:return out
    def ins(q):return q[axis]<=lim if keep_less else q[axis]>=lim
    a=p[-1];ia=ins(a)
    for b in p:
        ib=ins(b)
        if ia!=ib:
            t=(lim-a[axis])/(b[axis]-a[axis]);o=1-axis
            c=[0,0];c[axis]=lim;c[o]=a[o]+(b[o]-a[o])*t;out.append(tuple(c))
        if ib:out.append(b)
        a,ia=b,ib
    return out
tiles={}
def split(p,axis,lo,hi,fixed):   # lo,hi in tile indices along this axis
    if len(p)<3:return
    if hi-lo==1:
        if axis==0:
            ny=H//T+1;split(p,1,0,ny,lo)
        else:tiles.setdefault((fixed,lo),[]).append(p)
        return
    mid=(lo+hi)//2
    v=[q[axis] for q in p];mn,mx=min(v),max(v)
    if mn<mid*T+M:split(half(p,axis,mid*T+M,True) if mx>mid*T+M else p,axis,lo,mid,fixed)
    if mx>mid*T-M:split(half(p,axis,mid*T-M,False) if mn<mid*T-M else p,axis,mid,hi,fixed)
n=0
for fn in ('ne10.geojson','ne10i.geojson'):
    g=json.load(open(fn))
    for f in g['features']:
        G=f['geometry']
        if not G:continue
        P=G['coordinates'] if G['type']=='MultiPolygon' else [G['coordinates']]
        for poly in P:
            for r in poly:
                if all(c[1]<LAT1 for c in r):continue
                q=[((c[0]+180)*U,(LAT0-c[1])*U) for c in r]
                q=[(min(max(x,-M*2),W+M*2),min(max(y,-M*2),H+M*2)) for x,y in q]
                if q[0]==q[-1]:q=q[:-1]
                split(q,0,0,W//T,None);n+=1
out=[];pts=0
for (tx,ty),rings in sorted(tiles.items()):
    if ty<0 or ty*T>=H:continue
    parts=[]
    for q in rings:
        px,py=round(q[0][0]),round(q[0][1]);seg=[]
        for x,y in q[1:]:
            x,y=round(x),round(y)
            if (x,y)==(px,py):continue
            seg.append('%d %d'%(x-px,y-py));px,py=x,y
        if len(seg)<2:continue
        parts.append('M%d %d'%(round(q[0][0]),round(q[0][1]))+'l'+' '.join(seg)+'z');pts+=len(seg)
    if parts:out.append('%d,%d\t%s'%(tx,ty,''.join(parts).replace(' -','-')))
d='\n'.join(out);open('coast.txt','w')  # run beside Natural Earth's ne_10m_land and ne_10m_minor_islands as ne10.geojson and ne10i.geojson.write(d)
import gzip;print(len(d),len(gzip.compress(d.encode())),pts,len(out),n,max(len(l) for l in out))
