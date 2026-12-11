/* Self-test for the Halcyon Symbios reader: a simulated computer serves a logbook and dives built here by hand, in numbered
   blocks, and the dives that come out of the driver are checked. */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const drv=require('../../dc/halcyon.js');
const B=DC.B;

const le=(v,n)=>Array.from({length:n},(_,i)=>(v>>>(8*i))&255);
const rec=(type,len,fill)=>{const r=new Uint8Array(len);r[0]=type;r[1]=len;fill(r);return r};
const EPOCH=1609459200;

/* the records of a dive log */
const version=(a,b)=>rec(0x0F,4,r=>{r[2]=a;r[3]=b});
const header=o=>rec(0x01,64,r=>{
  r[2]=o.model;r[3]=1;r[4]=0;r[5]=2;r[6]=3;r[7]=4;r[10]=o.step;r[13]=o.mode;r[14]=o.zone&255;
  r.set(le(o.atm,2),16);r.set(le(o.number,2),18);r.set(le(o.surface,2),22);r.set(le(o.began,4),24);r.set(le(o.serial,4),28)});
const gasConfig=(slot,o2,he)=>rec(0x11,8,r=>{r[2]=slot;r[3]=o2;r[4]=he});
const gasSwitch=(o2,he)=>rec(0x02,4,r=>{r[2]=o2;r[3]=he});
const depth=cm=>rec(0x03,4,r=>r.set(le(cm,2),2));
const temp=v=>rec(0x04,4,r=>r.set(le(v,2),2));
const transmitter=(slot,p,id)=>rec(0x06,12,r=>{r[2]=slot;r.set(le(p,2),6);r.set(le(id,2),8)});
const tankTx=(n,p)=>rec(0x12,8,r=>{r[2]=n;r.set(le(p,2),6)});
const rebreather=(p,id)=>rec(0x0D,12,r=>{r[2]=70;r[3]=71;r[4]=72;r.set(le(p,2),8);r.set(le(id,2),10)});
const deco=(ndt,ceiling)=>rec(0x0A,16,r=>{r[2]=ndt;r[3]=ceiling});
const gf=(lo,hi)=>rec(0x0B,4,r=>{r[2]=lo;r[3]=hi});
const gfOld=()=>rec(0x15,6,()=>{});
const compass=()=>rec(0x0E,4,r=>r.set(le(270,2),2));
const unknown=()=>rec(0x40,5,()=>{});
const footer=ended=>rec(0x0C,16,r=>r.set(le(ended,4),8));
const entry=(number,fp)=>{const e=new Uint8Array(32);e.set(le(number,2),16);e.set(fp,20);return e};

/* 2026-05-28 12:26 UTC, on a clock two hours ahead of UTC */
const T1=Date.UTC(2026,4,28,12,26,0)/1000-EPOCH;
const dive1=B.cat(
  version(1,12),
  header({model:7,step:10,mode:0,zone:2,atm:1013,number:12,surface:1,began:T1,serial:70012345}),
  gasConfig(1,32,0),gasConfig(2,50,0),gf(40,85),
  transmitter(1,2070,0x1234),temp(201),depth(520),
  depth(2010),temp(195),transmitter(1,2001,0x1234),deco(30,0),gfOld(),compass(),
  depth(3120),temp(185),transmitter(1,1800,0x1234),deco(0,6),unknown(),
  depth(1200),temp(186),transmitter(2,1500,0x1234),deco(0,3),
  depth(600),gasConfig(1,32,0),transmitter(1,560,0x1234),deco(20,0),
  footer(T1+2460));
/* a rebreather dive, with an oxygen bottle and a diluent switch given by mix alone */
const T2=Date.UTC(2026,4,27,7,5,0)/1000-EPOCH;
const dive2=B.cat(
  version(1,12),
  header({model:7,step:5,mode:1,zone:2,atm:990,number:11,surface:0,began:T2,serial:70012345}),
  gasSwitch(21,35),rebreather(1900,77),depth(1000),temp(221),
  depth(1800),tankTx(3,15000),rebreather(1850,77),
  depth(900),gasSwitch(50,0),
  footer(T2+1800));
/* an old log, without a time zone and without a closing record */
const T3=Date.UTC(2024,0,10,9,30,0)/1000-EPOCH;
const dive3=B.cat(
  version(1,8),
  header({model:1,step:20,mode:4,zone:0,atm:1000,number:3,surface:0,began:T3,serial:1001}),
  depth(800),depth(1500),depth(300));

function computer(dives,opt={}){
  /* the logbook lists the oldest dive first */
  const book=B.cat(...dives.map(d=>entry(d.number,d.fp)));
  const asked=[];
  let port,queue=[],sent=null,blocks=0;
  const reply=(cmd,body)=>{const p=Uint8Array.from([cmd|0x80,0x06,...body,0]);p[p.length-1]=drv.crc8(p.subarray(1,p.length-1));return p};
  const refuse=(cmd,code)=>{const p=Uint8Array.from([cmd|0x80,0x15,code,0]);p[3]=drv.crc8(p.subarray(1,3));return p};
  const cut=(cmd,data)=>{
    const out=[];
    for(let o=0,n=1;o<data.length||!out.length;o+=200,n++){
      const last=o+200>=data.length;
      out.push(reply(cmd,[...le(n|(last?0x8000:0),2),...data.subarray(o,o+200)]));
    }
    return out;
  };
  const next=()=>{
    sent=queue.shift();blocks++;
    const p=sent.slice();
    if(opt.corrupt&&opt.corrupt(blocks))p[5]^=0xFF;
    port.feed(p);
  };
  function answer(p){
    const cmd=p[0];
    if(p.length>1)assert.strictEqual(p[p.length-1],drv.crc8(p.subarray(1,p.length-1)),'command checksum');
    if(cmd===0x01){
      const info=new Uint8Array(20);info.set(le(70012345,4));info[5]=7;info[16]=2;info[17]=3;info[18]=4;
      port.feed(reply(cmd,info));
    }else if(cmd===0x04){
      if(opt.empty)return port.feed(refuse(cmd,5));
      queue=cut(0x08,book);port.feed(reply(cmd,le(book.length,4)));
    }else if(cmd===0x05){
      const n=B.u16le(p,1);asked.push(n);
      const d=dives.find(x=>x.number===n);
      if(!d.data)return port.feed(refuse(cmd,5));
      queue=cut(0x09,d.data);port.feed(reply(cmd,le(d.data.length,4)));
    }else if(cmd===0x08||cmd===0x09)next();
    else if(cmd===0x06){if(queue.length)next()}
    else if(cmd===0x15){
      /* asked to repeat: send the same block again */
      blocks++;
      const r=sent.slice();
      if(opt.corrupt&&opt.corrupt(blocks))r[5]^=0xFF;
      port.feed(r);
    }else throw new Error('unexpected command');
  }
  port=new DC.Port(async b=>answer(b),{name:'H07ABC'});
  return {port,asked};
}
function context(known){
  const dives=[],lines=[],log=[];
  return {dives,lines,logged:log,model:'Halcyon Symbios Handset',known:fp=>!!(known&&known.includes(fp)),dive:d=>dives.push(d),
    progress:t=>lines.push(t),log:t=>log.push(t),cancelled:()=>false};
}
const LOG=[
  {number:3,fp:[1,2,3,4],data:dive3},
  {number:9,fp:[9,9,9,9],data:null},
  {number:11,fp:[0xAA,0xBB,0xCC,0x0B],data:dive2},
  {number:12,fp:[0xAA,0xBB,0xCC,0x0C],data:dive1}];

(async()=>{
  /* names */
  assert.strictEqual(drv.match({name:'H01-1234'}),'Halcyon Symbios HUD');
  assert.strictEqual(drv.match({name:'h07xyz'}),'Halcyon Symbios Handset');
  assert.strictEqual(drv.match({name:'2401070012'}),'Halcyon Symbios Handset');
  assert.strictEqual(drv.match({name:'24010100123'}),'Halcyon Symbios HUD');
  assert.strictEqual(drv.match({name:'240107001'}),null);
  assert.strictEqual(drv.match({name:'2401070A12'}),null);
  assert.strictEqual(drv.match({name:'2401020012'}),null);
  assert.strictEqual(drv.match({name:'H02'}),null);
  assert.strictEqual(drv.match({name:'Symbios'}),null);
  assert.strictEqual(DC.pick({name:'H01'}).driver.id,'halcyon');
  /* the check value of the standard CRC-8 */
  assert.strictEqual(drv.crc8(B.bytes('123456789')),0xF4);

  let sim=computer(LOG);
  let ctx=context();
  await drv.download(sim.port,ctx);
  assert.deepStrictEqual(sim.asked,[12,11,9,3]);
  assert.strictEqual(ctx.dives.length,3,'the dive that is no longer stored is skipped');
  let d=ctx.dives[0];
  assert.strictEqual(d.fp,'aabbcc0c');
  assert.strictEqual(d.start,'2026-05-28T14:26');
  assert.strictEqual(d.duration,2400);
  assert.strictEqual(d.maxDepth,31.2);
  assert.strictEqual(d.tMin,18.5);
  assert.strictEqual(d.mode,'oc-rec');
  assert.strictEqual(d.surfP,1.013);
  assert.deepStrictEqual(d.gf,[40,85]);
  assert.deepStrictEqual(d.gases,[{o2:32,he:0},{o2:50,he:0}]);
  assert.deepStrictEqual(d.tanks,[{p0:207,p1:56}]);
  assert.strictEqual(d.serial,'70012345');
  assert.strictEqual(d.fw,'2.3.4');
  assert.deepStrictEqual(d.samples.map(s=>s.t),[10,20,30,40,50]);
  assert.deepStrictEqual(d.samples.map(s=>s.d),[5.2,20.1,31.2,12,6]);
  assert.deepStrictEqual(d.samples.map(s=>s.p),[207,200.1,180,150,56]);
  assert.deepStrictEqual(d.samples.map(s=>s.gas),[0,undefined,undefined,1,0]);
  assert.deepStrictEqual(d.samples.map(s=>s.deco),[undefined,false,true,true,false]);
  assert.strictEqual(d.samples[0].temp,20.1);
  assert.strictEqual(d.decoSec,20);
  d=ctx.dives[1];
  assert.strictEqual(d.fp,'aabbcc0b');
  assert.strictEqual(d.start,'2026-05-27T09:05');
  assert.strictEqual(d.duration,1800);
  assert.strictEqual(d.mode,'ccr');
  assert.strictEqual(d.maxDepth,18);
  assert.strictEqual(d.surfP,0.99);
  assert.deepStrictEqual(d.gases,[{o2:21,he:35},{o2:50,he:0}]);
  assert.deepStrictEqual(d.tanks,[{p0:190,p1:185},{p0:150,p1:150}]);
  assert.deepStrictEqual(d.samples.map(s=>s.p),[190,185,undefined]);
  assert.deepStrictEqual(d.samples.map(s=>s.gas),[0,undefined,1]);
  assert.deepStrictEqual(d.samples.map(s=>s.t),[5,10,15]);
  d=ctx.dives[2];
  const when=new Date((T3+EPOCH)*1000);
  assert.strictEqual(d.start,B.stamp(when.getFullYear(),when.getMonth()+1,when.getDate(),when.getHours(),when.getMinutes()));
  assert.strictEqual(d.mode,'gauge');
  assert.strictEqual(d.duration,60);
  assert.strictEqual(d.maxDepth,15);
  assert.strictEqual(d.gases,undefined);
  assert.ok(ctx.lines.includes('Downloading dive 4 of 4…'));

  /* stopping at a dive already in the logbook, before anything of it is fetched */
  sim=computer(LOG);
  ctx=context(['aabbcc0b']);
  await drv.download(sim.port,ctx);
  assert.deepStrictEqual(sim.asked,[12]);
  assert.strictEqual(ctx.dives.length,1);

  /* one damaged block is asked for again and the download carries on */
  sim=computer(LOG,{corrupt:n=>n===2});
  ctx=context();
  await drv.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,3);
  assert.strictEqual(ctx.dives[0].maxDepth,31.2);
  assert.ok(ctx.logged.some(t=>/damaged/.test(t)));

  /* a block that stays damaged is refused */
  sim=computer(LOG,{corrupt:n=>n>=2});
  ctx=context();
  await assert.rejects(drv.download(sim.port,ctx),/garbled/);
  assert.strictEqual(ctx.dives.length,0);

  /* a computer with no logbook yet gives no dives and no error */
  sim=computer(LOG,{empty:true});
  ctx=context();
  await drv.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,0);

  /* a record of the wrong size is refused */
  const broken=dive3.slice();broken[5]=60;
  assert.throws(()=>drv.parse(broken,'00'),/damaged/);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
