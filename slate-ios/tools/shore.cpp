// Stream the little-endian polygon data from the OSM land shapefile.
// Simplify each ring before clipping so adjacent tiles share identical edges.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>
#include <cstdint>
using namespace std;
struct Point {double x,y;};
using Ring=vector<Point>;
using Bytes=vector<uint8_t>;
static Bytes tiles[180][360];
double tolerance;
void simplify(const Point *p,int end,Ring &out){
    double dx=p[end].x-p->x,dy=p[end].y-p->y,len=dx*dx+dy*dy;
    double worst=tolerance*tolerance;
    int split=0;
    for(int i=1;i<end;i++){
        double x=p[i].x-p->x,y=p[i].y-p->y;
        double t=len?clamp((x*dx+y*dy)/len,0.,1.):0;
        x-=t*dx;y-=t*dy;
        double d=x*x+y*y;
        if(d>worst){worst=d;split=i;}
    }
    if(split){
        simplify(p,split,out);
        simplify(p+split,end-split,out);
    }else out.push_back(*p);
}
Ring clip(const Ring &ring,double x,double y,double limit){
    Ring out;
    if(ring.empty())return out;
    auto d=[&](Point a){return a.x*x+a.y*y-limit;};
    Point a=ring.back();
    for(Point b:ring){
        if((d(a)>0)!=(d(b)>0)){
            double t=d(a)/(d(a)-d(b));
            out.push_back({a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t});
        }
        if(d(b)<=0)out.push_back(b);
        a=b;
    }
    return out;
}
void put(Bytes &v,int a){
    while(a>=128){v.push_back((a&127)|128);a>>=7;}
    v.push_back(a);
}
int zig(int a){return a<0?-2*a-1:2*a;}
void encode(const Ring &ring,int x,int y){
    if(ring.size()<3)return;
    auto &v=tiles[y+90][x+180];
    put(v,ring.size());
    int u=0,w=0;
    for(auto p:ring){
        int a=round((p.x-x)*50000),b=round((p.y-y)*50000);
        put(v,zig(a-u));put(v,zig(b-w));u=a;w=b;
    }
}
void add(const Point *p,int n){
    Ring r;
    simplify(p,n-1,r);
    if(r.size()<3)return;
    double l=180,b=90,h=-90,e=-180;
    for(auto a:r){l=min(l,a.x);b=min(b,a.y);h=max(h,a.y);e=max(e,a.x);}
    int x0=max(-180,(int)floor(l)),y0=max(-90,(int)floor(b));
    if(x0+1>=e && y0+1>=h && x0<180 && y0<90){encode(r,x0,y0);return;}
    for(int y=y0;y<h&&y<90;y++){
        auto row=clip(clip(r,0,-1,-y),0,1,y+1);
        for(int x=x0;x<e&&x<180;x++)encode(clip(clip(row,-1,0,-x),1,0,x+1),x,y);
    }
}
void readExact(void *ptr,size_t n){if(fread(ptr,1,n,stdin)!=n)exit(2);}
int main(int argc,char **argv){
    if(argc!=2)return 2;
    tolerance=atof(argv[1])/111195.;
    uint32_t head[25];readExact(head,100);
    if(head[8]!=5)return 2;
    uint32_t record[2];
    long count=0;
    while(fread(record,4,2,stdin)==2){
        int size=__builtin_bswap32(record[1])*2;
        int kind;readExact(&kind,4);
        if(!kind)continue;
        if(kind!=5)return 2;
        double box[4];readExact(box,32);
        int parts,n;readExact(&parts,4);readExact(&n,4);
        if(parts<=0||n<=0||size!=44+4*parts+16*n)return 2;
        vector<int> offsets(parts+1);readExact(offsets.data(),4*parts);offsets[parts]=n;
        Ring points(n);readExact(points.data(),16*n);
        for(int i=0;i<parts;i++)add(points.data()+offsets[i],offsets[i+1]-offsets[i]);
        count+=n;
    }
    if(count<1000000)return 2;
    fprintf(stderr,"%ld input vertices\n",count);
    for(auto &row:tiles)for(auto &tile:row){
        uint32_t n=tile.size();fwrite(&n,4,1,stdout);
        if(n)fwrite(tile.data(),1,n,stdout);
    }
}
