const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const decoder=require('../atlas.js');
const read=name=>fs.readFileSync(path.join(__dirname,'../atlas',name+'.bin'));

test('every ten-degree block decodes, with no vertices outside their one-degree tile',()=>{
  let points=0;
  for(let w=-180;w<180;w+=10)for(let s=-90;s<90;s+=10){
    const b=read('c'+w+'_'+s);
    const chunks=decoder.block(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));
    for(const [id,bytes] of chunks){
      assert.ok(id<100);
      const x=w+id%10,y=s+Math.floor(id/10);
      for(const a of decoder.decode(bytes,x,y,a=>a)){
        points+=a.length/3;
        assert.ok(a.length>=9);
        for(let j=0;j<a.length;j+=3){
          const lat=Math.asin(a[j+2])*180/Math.PI;
          const lon=Math.atan2(a[j+1],a[j])*180/Math.PI;
          if(!(lat>=y-1e-6&&lat<=y+1.000001&&lon>=x-1e-6&&lon<=x+1.000001))
            assert.fail([x,y,lon,lat].join(','));
        }
      }
    }
  }
  assert.ok(points>10000000)
});

test('depth index covers the directory and all bands have complete rings',()=>{
  const b=read('depths'),end=b.indexOf(10);
  const rows=JSON.parse(b.subarray(0,end).toString());
  let next=0;
  for(const [start,size,kind,w,s,e,n,unit] of rows){
    assert.equal(start,next);
    next+=size;
    const get=i=>b.readUInt32LE(i);
    for(let i=start+end+1;i<next+end+1;){
      const stop=i+8+get(i+4);
      assert.ok(stop<=next+end+1&&get(i)>0);
      i+=8;
      while(i<stop){
        const count=get(i);i+=4;
        assert.ok(count>=4);
        assert.equal(get(i),get(i+4*(count-1)));
        for(let j=0;j<count;j++,i+=4){
          assert.ok(w+unit*b.readUInt16LE(i)<=e+unit);
          assert.ok(s+unit*b.readUInt16LE(i+2)<=n+unit);
        }
      }
      assert.equal(i,stop);
    }
  }
  assert.equal(next,b.length-end-1);
  const covers=(x,y,k)=>rows.some(([,,kind,w,s,e,n])=>kind===k&&x>=w&&x<=e&&y>=s&&y<=n);
  for(const [w,s,e,n] of Object.values(require('../maps/index.json')))assert.ok(covers((w+e)/2,(s+n)/2,1));
  for(const [x,y] of [[-121.94,36.52],[-118.32,33.35],[-156.68,20.88],[-156,19.6]])assert.ok(covers(x,y,2));
  assert.ok(!covers(-68.32,12.21,2));
});
