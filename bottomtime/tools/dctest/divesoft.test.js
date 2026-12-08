/* Self-test for the Divesoft reader: a simulated Freedom or Liberty, written from the computer's side of the protocol, with a
   logbook built by hand. Run with `node divesoft.test.js`; prints `ok`. */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const drv=require('../../dc/divesoft.js');
const {B,C}=DC;

/* ---- building a logbook */

const u16=v=>[v&255,v>>8&255];
const u32=v=>[v&255,v>>>8&255,v>>>16&255,v>>>24&255];
const Y2K=Date.UTC(2000,0,1)/1000;
const secs=(y,mo,d,h,mi)=>Date.UTC(y,mo-1,d,h,mi)/1000-Y2K;

function rec(type,t,id,body){
  const r=new Uint8Array(16);
  r.set(u32((type|t<<4|id<<21)>>>0),0);
  r.set(body,4);
  return r;
}
const point=(t,cm,temp10,ceilingCm,id=0)=>rec(0,t,id,[...u16(cm),0,0,...u32(((temp10&0x3FF)<<20|5<<10|9)>>>0),...u16(ceilingCm),0,0]);
const cfgDeco=(misc,lo,hi)=>rec(6,0,4,[...u16(misc),0,0,lo,hi]);
const cfgVersion=(a,b,c)=>rec(6,0,5,[19,4,0,a,b,c]);
const cfgTank=(o2,he,vol10,work,sender,gid)=>rec(6,0,7,[o2,he,...u16(vol10),...u16(work),sender,gid]);
const cfgDiluents=list=>rec(6,0,9,list.flatMap(g=>[g[0],g[1],g[2]]));
const event=(type,t,ev,o2,he,mode=0)=>rec(type,t,0,[...u16(ev),o2,he,mode]);
const tankP=(t,byIndex)=>{const b=new Array(12).fill(0xFF);for(const k in byIndex)b[k]=byIndex[k];return rec(7,t,7,b)};
const empty=()=>new Uint8Array(16).fill(0xFF);

function sealed(h){const c=C.crc16ansi(h.subarray(6),0xFFFF,0);h[4]=c&255;h[5]=c>>8;return h}

function logV2(o,records){
  const h=new Uint8Array(64);
  h.set(B.bytes('DiVE'),0);
  h.set(u32(o.when),8);h.set(u32(o.duration),12);h[18]=o.mode;h.set(u32(records.length),20);
  h.set(u16(o.tMin10&0xFFFF),24);h.set(u16(o.maxCm),28);h.set(u16(o.air),32);h.set(u16(o.avgCm),38);
  h.set(u16(o.zoneMin&0xFFFF),40);h.set(B.bytes(o.serial),52);
  return B.cat(sealed(h),...records);
}
function logV1(o,records){
  const h=new Uint8Array(32);
  h.set(B.bytes('DivE'),0);
  h.set(u32(o.when),8);
  h.set(u32((o.duration|o.mode<<27)>>>0),12);
  h.set(u32((records.length|(o.tMin10&0x3FF)<<18)>>>0),16);
  h.set(u16(o.maxCm),20);h.set(u16(o.air),24);h[26]=o.dilO2;h[27]=o.dilHe;
  return B.cat(sealed(h),...records);
}

/* Dive A (newest): open circuit, salt water, two tanks with transmitters, a switch to the second gas, a little deco. */
const diveA=logV2({when:secs(2026,5,28,12,26),zoneMin:120,duration:1500,mode:1,tMin10:-15,maxCm:4210,air:10130,avgCm:2050,serial:'F4BT00012345'},[
  cfgVersion(2,5,7),
  cfgDeco(0x02,30,80),
  cfgTank(21,35,120,232,3,1),
  cfgTank(50,0,70,200,5,2),
  event(1,0,5,21,35),
  point(0,0,203,0),
  tankP(0,{3:100,5:95}),
  point(10,320,198,0),
  empty(),
  tankP(10,{3:99}),
  point(600,4210,-15,300),
  tankP(600,{3:60}),
  point(599,4200,-15,300),             // the clock slipping back a second: dropped
  point(900,2100,40,600),
  event(1,905,5,50,0),                 // a switch in a second of its own: lands on the next depth point
  point(906,2090,41,600,1),            // the second kind of point: depth only
  tankP(906,{3:45,5:94}),
  point(1200,600,90,0),
  point(1500,0,150,0),
  tankP(1500,{3:40,5:80})
]);

/* Dive B: an older-format rebreather dive in fresh water, with the diluent named in the header and a bailout. */
const diveB=logV1({when:secs(2025,11,2,9,5),duration:2400,mode:2,tMin10:-23,maxCm:6050,air:9800,dilO2:10,dilHe:50},[
  cfgDeco(0x00,40,85),
  cfgDiluents([[10,50,1],[21,0,3],[0,0,0],[0,0,0]]),
  point(0,0,120,0,0x3FF),
  point(1200,6050,-23,0,0x3FF),
  event(3,1800,24,18,45,1),            // off the loop on to open circuit
  point(1800,3000,10,900,0x3FF),
  point(2400,0,100,0,0x3FF)
]);

/* Dive C (oldest): a gauge dive, bubble model set, in a time zone west of Greenwich. */
const diveC=logV2({when:secs(2025,8,1,2,0),zoneMin:-300,duration:600,mode:5,tMin10:251,maxCm:1234,air:10000,avgCm:800,serial:'F4BT00012345'},[
  cfgDeco(0x22,0,0),
  point(0,0,260,0),
  point(300,1234,251,0),
  point(600,0,255,0)
]);

const fpOf=n=>Uint8Array.from({length:20},(_,i)=>(n*37+i*11+0x70)&255);   // includes 0x7D and 0x7E for some n
const book=()=>[{handle:0x7E7D0003,log:diveA,fp:fpOf(1)},{handle:1,log:diveC,fp:fpOf(3)}];
const oldBook=()=>[{handle:0x00007D02,log:diveB,fp:fpOf(2)}];   // a computer keeps one format, so the older one is its own logbook

/* ---- the simulated computer */

class Sim{
  constructor(dives,opt={}){
    this.dives=dives;this.opt=opt;this.inbox=[];this.asked=[];this.hello=null;
    this.port=new DC.Port(async b=>{this.take(b)},{name:opt.name||'Freedom 0123',mtu:opt.mtu||20});
  }
  /* bytes from the app: cut the stream at 0x7E, undo the escapes, act on each whole frame */
  take(bytes){
    assert(bytes.length<=this.port.mtu,'a packet larger than the link takes');
    for(const c of bytes){
      if(c!==0x7E){this.inbox.push(c);continue}
      if(!this.inbox.length)continue;
      const f=[];
      for(let i=0;i<this.inbox.length;i++)f.push(this.inbox[i]===0x7D?this.inbox[++i]^0x20:this.inbox[i]);
      this.inbox=[];
      this.handle(Uint8Array.from(f));
    }
  }
  handle(p){
    const len=B.u16le(p,4),type=B.u16le(p,2);
    assert.strictEqual(p.length,len+8);
    assert.strictEqual(B.u16le(p,p.length-2),C.crc16r(p.subarray(0,p.length-2),0xFFFF,0xFFFF),'app sent a bad checksum');
    assert.strictEqual(p[1],0xC0,'flags of a one-packet request');
    assert.strictEqual(p[0]>>4,0);
    const seq=p[0]&15,d=p.subarray(6,6+len);
    this.asked.push(type);
    const v1=this.opt.v1;
    if(type===2){
      this.hello=B.ascii(d.subarray(2));
      assert.strictEqual(B.u16le(d,0),1);
      this.reply(seq,3,B.cat(Uint8Array.of(1,0,1,4),B.bytes('F4BT-00012345678'),new Uint8Array(16)));
    }else if(type===4){
      this.reply(seq,5,B.cat(Uint8Array.of(19,4,0,2,5,9),Uint8Array.from(u32(1234)),B.bytes('F4BT-00012345678')));
    }else if(type===66){
      assert.strictEqual(len,6);assert.strictEqual(d[4],1);
      const from=B.u32le(d,0);
      let i=from===0xFFFFFFFF?0:this.dives.findIndex(x=>x.handle===from)+1;
      assert(i>=0);
      const hs=v1?32:64,out=[];
      for(let n=0;n<d[5]&&i<this.dives.length;n++,i++){
        const x=this.dives[i];
        out.push(Uint8Array.from(u32(x.handle)),x.fp,x.log.subarray(0,hs));
      }
      this.reply(seq,v1?67:71,B.cat(...out));
    }else if(type===64){
      assert.strictEqual(len,12);
      const x=this.dives.find(y=>y.handle===B.u32le(d,0));
      assert(x,'asked for a dive that is not there');
      assert.strictEqual(B.u32le(d,4),0);
      assert.strictEqual(B.u32le(d,8),x.log.length,'asked for the wrong length');
      this.reply(seq,65,x.log);
    }else assert.fail('unknown message '+type);
  }
  reply(seq,type,data){
    const stream=[0x55,0xAA];          // noise before the first frame
    let o=0,count=0;
    do{
      const n=Math.min(256,data.length-o),last=o+n===data.length;
      const p=B.cat(Uint8Array.of((count&15)<<4|seq,last?0x40:0,...u16(type),...u16(n)),data.subarray(o,o+n),new Uint8Array(2));
      const c=C.crc16r(p.subarray(0,p.length-2),0xFFFF,0xFFFF);
      p[p.length-2]=c&255;p[p.length-1]=c>>8;
      if(this.opt.spoil&&this.opt.spoil(type,count))p[7]^=0x10;
      stream.push(0x7E);
      for(const b of p){if(b===0x7E||b===0x7D)stream.push(0x7D,b^0x20);else stream.push(b)}
      stream.push(0x7E);
      o+=n;count++;
    }while(o<data.length);
    /* handed over in pieces that ignore where frames begin and end */
    const size=this.opt.piece||57;
    for(let i=0;i<stream.length;i+=size)this.port.feed(Uint8Array.from(stream.slice(i,i+size)));
  }
}

function context(known=[],cancelAfter=Infinity){
  const c={model:'Freedom',dives:[],lines:[],logs:[],asked:[],
    known:fp=>{c.asked.push(fp);return known.includes(fp)},
    dive:d=>c.dives.push(d),progress:t=>c.lines.push(t),log:t=>c.logs.push(t),
    cancelled:()=>c.dives.length>=cancelAfter};
  return c;
}
async function fails(p,re){
  let err=null;
  try{await p}catch(e){err=e}
  assert(err,'expected a failure');
  assert(re.test(err.message),'unexpected message: '+err.message);
}

(async()=>{
  /* recognising the computer */
  assert.strictEqual(drv.match({name:'Freedom 0123',services:[]}),'Freedom');
  assert.strictEqual(drv.match({name:'LIBERTY-77',services:[]}),'Liberty');
  assert.strictEqual(drv.match({name:'liberty',services:[]}),'Liberty');
  assert.strictEqual(drv.match({name:'My Freedom',services:[]}),null);
  assert.strictEqual(drv.match({name:'Free',services:[]}),null);
  assert.strictEqual(drv.match({name:'',services:[]}),null);
  assert.strictEqual(DC.pick({name:'Freedom+ 9',services:[]}).driver.id,'divesoft');

  /* a whole download */
  {
    const sim=new Sim(book()),ctx=context();
    await drv.download(sim.port,ctx);
    assert.deepStrictEqual(sim.asked,[2,4,66,64,64]);
    assert.strictEqual(sim.hello,'Slate');
    assert.strictEqual(ctx.dives.length,2);
    const [a,c]=ctx.dives;

    assert.strictEqual(a.fp,B.hex(fpOf(1)));
    assert.strictEqual(a.fp.length,40);
    assert.strictEqual(a.start,'2026-05-28T14:26');           // 12:26 UTC, two hours east
    assert.strictEqual(a.duration,1500);
    assert.strictEqual(a.maxDepth,42.1);
    assert.strictEqual(a.avgDepth,20.5);
    assert.strictEqual(a.tMin,-1.5);
    assert.strictEqual(a.surfP,1.013);
    assert.strictEqual(a.mode,'oc-rec');
    assert.strictEqual(a.water,'salt');
    assert.deepStrictEqual(a.gf,[30,80]);
    assert.deepStrictEqual(a.gases,[{o2:21,he:35},{o2:50,he:0}]);
    assert.deepStrictEqual(a.tanks,[{p0:200,p1:80,vol:12},{p0:190,p1:160,vol:7}]);
    assert.strictEqual(a.serial,'F4BT-00012345678');
    assert.strictEqual(a.fw,'2.5.7');
    assert.strictEqual(a.decoSec,306);                         // 600 to 906
    assert.deepStrictEqual(a.samples,[
      {t:0,gas:0,d:0,temp:20.3,deco:false,p:200},
      {t:10,d:3.2,temp:19.8,deco:false,p:198},
      {t:600,d:42.1,temp:-1.5,deco:true,p:120},
      {t:900,d:21,temp:4,deco:true},
      {t:906,d:20.9,p:90,gas:1},
      {t:1200,d:6,temp:9,deco:false},
      {t:1500,d:0,temp:15,deco:false,p:80}
    ]);

    assert.strictEqual(c.start,'2025-07-31T21:00');           // 02:00 UTC, five hours west
    assert.strictEqual(c.mode,'gauge');
    assert.strictEqual(c.maxDepth,12.34);
    assert.strictEqual(c.tMin,25.1);
    assert.strictEqual(c.water,'salt');
    assert.strictEqual(c.gf,undefined);
    assert.strictEqual(c.gases,undefined);
    assert.strictEqual(c.samples.length,3);
    assert(ctx.lines.includes('Downloading dive 2 of 2…'));
  }

  /* the same over a link with large packets, the answers arriving a byte at a time */
  {
    const sim=new Sim(book(),{mtu:185,piece:1}),ctx=context();
    await drv.download(sim.port,ctx);
    assert.strictEqual(ctx.dives.length,2);
  }

  /* the older format */
  {
    const sim=new Sim(oldBook(),{v1:true}),ctx=context();
    await drv.download(sim.port,ctx);
    assert.strictEqual(ctx.dives.length,1);
    const b=ctx.dives[0];
    assert.strictEqual(b.fp,B.hex(fpOf(2)));
    assert.strictEqual(b.start,'2025-11-02T09:05');
    assert.strictEqual(b.duration,2400);
    assert.strictEqual(b.maxDepth,60.5);
    assert.strictEqual(b.avgDepth,undefined);
    assert.strictEqual(b.tMin,-2.3);
    assert.strictEqual(b.surfP,0.98);
    assert.strictEqual(b.mode,'ccr');
    assert.strictEqual(b.water,'fresh');
    assert.deepStrictEqual(b.gf,[40,85]);
    assert.deepStrictEqual(b.gases,[{o2:10,he:50},{o2:21,he:0},{o2:18,he:45}]);
    assert.strictEqual(b.tanks,undefined);
    assert.strictEqual(b.fw,'2.5.9');                          // no version in the log: the computer's present one
    assert.strictEqual(b.decoSec,600);
    assert.deepStrictEqual(b.samples,[
      {t:0,gas:0,d:0,temp:12,deco:false},
      {t:1200,d:60.5,temp:-2.3,deco:false},
      {t:1800,gas:2,d:30,temp:1,deco:true},
      {t:2400,d:0,temp:10,deco:false}
    ]);
  }

  /* stopping at a dive Slate already has: nothing older is asked about or fetched */
  {
    const sim=new Sim(book()),ctx=context([B.hex(fpOf(3))]);
    await drv.download(sim.port,ctx);
    assert.deepStrictEqual(ctx.dives.map(d=>d.fp),[B.hex(fpOf(1))]);
    assert.deepStrictEqual(sim.asked,[2,4,66,64]);
    assert.deepStrictEqual(ctx.asked,[B.hex(fpOf(1)),B.hex(fpOf(3))]);
  }
  {
    const sim=new Sim(book()),ctx=context([B.hex(fpOf(1))]);
    await drv.download(sim.port,ctx);
    assert.strictEqual(ctx.dives.length,0);
    assert.deepStrictEqual(sim.asked,[2,4,66]);
  }

  /* closing the dialog part-way */
  {
    const sim=new Sim(book()),ctx=context([],1);
    await drv.download(sim.port,ctx);
    assert.strictEqual(ctx.dives.length,1);
  }

  /* an empty logbook */
  {
    const sim=new Sim([]),ctx=context();
    await drv.download(sim.port,ctx);
    assert.strictEqual(ctx.dives.length,0);
  }

  /* a logbook longer than one page of the list, in the older list format */
  {
    const many=[];
    for(let i=0;i<103;i++)many.push({handle:1000-i,fp:Uint8Array.from({length:20},(_,k)=>k===0?i:k),
      log:logV1({when:secs(2024,1,1,0,0)-i*86400,duration:60,mode:4,tMin10:200,maxCm:500+i,air:10000,dilO2:0,dilHe:0},[point(0,0,200,0),point(60,500+i,200,0)])});
    const sim=new Sim(many,{v1:true,mtu:100,piece:244}),ctx=context();
    await drv.download(sim.port,ctx);
    assert.strictEqual(ctx.dives.length,103);
    assert.deepStrictEqual(sim.asked.slice(0,5),[2,4,66,66,64]);
    assert.strictEqual(ctx.dives[102].maxDepth,6.02);
    assert.strictEqual(ctx.dives[102].mode,'free');
    assert.strictEqual(ctx.dives[0].start,'2024-01-01T00:00');
    assert.strictEqual(ctx.dives[0].gases,undefined);
  }

  /* a packet damaged on the way: the checksum catches it, in the hello and in the middle of a dive */
  await fails(drv.download(new Sim(book(),{spoil:t=>t===3}).port,context()),/damaged/);
  {
    const ctx=context();
    await fails(drv.download(new Sim(book(),{spoil:(t,n)=>t===65&&n===1}).port,ctx),/damaged/);
    assert.strictEqual(ctx.dives.length,0);
  }

  /* a log whose own header checksum is wrong, though it travelled intact */
  {
    const bad=book();
    bad[1].log=Uint8Array.from(bad[1].log);bad[1].log[30]^=1;
    const ctx=context();
    await fails(drv.download(new Sim(bad).port,ctx),/damaged/);
    assert.strictEqual(ctx.dives.length,1);
    assert.throws(()=>drv.parse(bad[1].log),/damaged/);
  }

  /* the log not matching what the list promised */
  {
    const sim=new Sim(book());
    const real=sim.reply.bind(sim);
    sim.reply=(seq,type,data)=>real(seq,type,type===65?diveC:data);
    await fails(drv.download(sim.port,context()),/unexpected/);
  }

  /* an answer of the wrong kind, and a computer that says nothing */
  {
    const sim=new Sim(book());
    const real=sim.reply.bind(sim);
    sim.reply=(seq,type,data)=>real(seq,type===5?1:type,data);
    await fails(drv.download(sim.port,context()),/unexpected/);
  }
  {
    const port=new DC.Port(async()=>{},{name:'Liberty'});
    const t=Date.now();
    await fails(drv.download(port,context()),/stopped answering/);
    assert(Date.now()-t<4000);
  }

  /* odd logs: a big step back in time, and something that is not a log at all */
  assert.throws(()=>drv.parse(logV2({when:0,zoneMin:0,duration:1,mode:1,tMin10:0,maxCm:0,air:0,avgCm:0,serial:''},[point(100,0,0,0),point(50,0,0,0)])),/could not be read/);
  assert.throws(()=>drv.parse(B.bytes('nonsense, not a dive at all, no')),/could not be read/);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
