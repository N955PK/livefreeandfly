/* Self-test for the Deep Six Excursion reader: a simulated computer answers the driver through a port, and the dives that
   come out are checked against the logbook bytes built here by hand. */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const drv=require('../../dc/deepsix.js');
const B=DC.B;

const le=(v,n)=>Array.from({length:n},(_,i)=>(v>>>(8*i))&255);
/* absolute pressure in millibar for a depth, the way the computer stores it */
const mbar=(m,atm,density)=>Math.round(m*density*9.80665/100)+atm;

/* a dive in the later format: self-describing samples, one gas change, a spell of deco */
function diveV1(o){
  const h=new Uint8Array(129);
  h[2]=129;h[3]=1;h[4]=o.mode;h[5]=10;h[7]=o.salinity;
  h.set(o.time,12);h[18]=4;
  h.set(le(o.duration,4),19);
  h.set(le(mbar(o.max,o.atm,1000+o.salinity*10),2),29);
  h.set(le(o.tMin,2),31);
  h.set(le(mbar(o.avg,o.atm,1000+o.salinity*10),2),33);
  h.set(B.bytes('D01-6A'),35);
  h.set(le(o.atm,2),45);
  h[127]=o.gf[0];h[128]=o.gf[1];
  const p=[];
  /* values: temperature every sample, deco every second sample, CNS never */
  p.push(3, 0,2,1, 1,7,2, 2,2,0);
  /* events: gas change, alarms, missed samples */
  p.push(3, 7,3, 8,1, 10,6);
  const density=1000+o.salinity*10;
  o.samples.forEach((s,i)=>{
    p.push(...le(mbar(s.d,o.atm,density),2));
    const ev=[];let mask=0;
    if(s.gas){mask|=1<<7;ev.push(...s.gas)}
    if(s.alarm){mask|=1<<8;ev.push(s.alarm)}
    if(s.missed){mask|=1<<10;ev.push(...le(s.missed[0],2),...le(s.missed[1],4))}
    if(mask)p.push(ev.length+2,...le(mask,2),...ev);else p.push(0);
    p.push(...le(s.temp,2));
    if(s.deco!==undefined)p.push(s.deco?2:0,...le(300,2),...le(mbar(3,o.atm,density),2),...le(60,2));
  });
  h.set(le(p.length,4),8);
  return {head:h,profile:Uint8Array.from(p)};
}
/* a dive in the original format */
function diveV0(o){
  const h=new Uint8Array(156);
  h[4]=o.mode;
  h.set(o.time,12);
  h.set(le(o.duration,4),20);h.set(le(20,4),24);
  h.set(le(mbar(o.max,o.atm,1024),2),28);
  h.set(le(o.tMin,2),32);
  h.set(B.bytes('D01-5C'),48);
  h.set(le(o.atm,4),56);
  const p=[];
  for(const s of o.samples){
    if(s.alarm)p.push(1,0,0,0,0,0,0,0);
    p.push(2,0,...le(mbar(s.d,o.atm,1024),2),...le(s.temp,2));
    if(s.cns)p.push(5,0,0,0,...le(s.cns,2));
  }
  h.set(le(p.length,4),8);
  return {head:h,profile:Uint8Array.from(p)};
}

/* the simulated computer: dives keyed by number, answering one packet per packet */
function computer(sw,dives,opt={}){
  const numbers=Object.keys(dives).map(Number).sort((a,b)=>a-b);
  const seen=[];
  let port;
  function answer(p){
    assert.strictEqual(p[p.length-1],drv.sum(p.subarray(0,p.length-1)),'command checksum');
    assert.strictEqual(p[3],p.length-5,'command length');
    const grp=p[0],cmd=p[1],arg=p.subarray(4,4+p[3]);
    seen.push((grp<<8|cmd).toString(16));
    let out;
    if(grp===0xB0&&cmd===0x28)out=[];
    else if(grp===0xA0&&cmd===1)out=B.bytes('HW0001');
    else if(grp===0xA0&&cmd===2)out=B.bytes(sw);
    else if(grp===0xA0&&cmd===3)out=B.bytes('DSX000123456');
    else if(grp===0xA0&&cmd===4)out=le(numbers[numbers.length-1],2);
    else if(grp===0xC0&&cmd===5)out=le(numbers.length,2);
    else if(grp===0xC0&&cmd===6)out=le(numbers[numbers.length-1],4);
    else if(grp===0xC0&&cmd===8){const i=numbers.indexOf(B.u32le(arg,0));out=le(numbers[i-1],4)}
    else if(grp===0xC0&&cmd===2)out=dives[B.u16le(arg,0)].head;
    else if(grp===0xC0&&cmd===3){
      const prof=dives[B.u16le(arg,0)].profile,off=B.u32le(arg,2);
      /* pieces of 100 bytes, the last padded out as the real one does */
      out=new Uint8Array(100);out.set(prof.subarray(off,off+100));
    }else throw new Error('unexpected command');
    const r=drv.frame(grp+1,cmd,p[2],out);
    if(opt.corrupt&&opt.corrupt(grp,cmd))r[r.length-1]^=0x55;
    port.feed(r);
  }
  port=new DC.Port(async b=>answer(b),{name:'EXCURSION'});
  return {port,seen};
}
function context(known){
  const dives=[],lines=[];
  return {dives,lines,model:'Deep Six Excursion',known:fp=>!!(known&&known.includes(fp)),dive:d=>dives.push(d),
    progress:t=>lines.push(t),log:()=>{},cancelled:()=>false};
}
const near=(a,b,eps,what)=>assert.ok(Math.abs(a-b)<=eps,what+': '+a+' vs '+b);

(async()=>{
  /* names */
  assert.strictEqual(drv.match({name:'EXCURSION'}),'Deep Six Excursion');
  assert.strictEqual(drv.match({name:'Crest-CR4'}),'Crest CR-4');
  assert.strictEqual(drv.match({name:'centauri'}),'Genesis Centauri');
  assert.strictEqual(drv.match({name:'ALPHA'}),'Scorpena Alpha');
  assert.strictEqual(drv.match({name:'ALPHA2'}),null);
  assert.strictEqual(drv.match({name:'EXCURSION 1'}),null);
  assert.strictEqual(DC.pick({name:'Excursion'}).driver.id,'deepsix');

  /* newer firmware: dive numbers 3, 7, and 9, with gaps the computer has to be asked about */
  const a=diveV1({mode:0,salinity:3,time:[26,5,28,14,26,30],duration:2400,max:30.5,avg:14.2,tMin:185,atm:1013,gf:[40,85],samples:[
    {d:5,temp:200,gas:[1,32,0]},
    {d:20,temp:195,deco:false},
    {d:30.5,temp:185,alarm:1},
    {d:12,temp:186,deco:true,gas:[2,50,0]},
    {d:6,temp:190,missed:[2,100]},
    {d:3,temp:192,deco:false}]});
  const b=diveV1({mode:3,salinity:0,time:[26,5,27,9,5,0],duration:1800,max:18,avg:9,tMin:221,atm:980,gf:[30,70],samples:[
    {d:10,temp:230,gas:[1,21,35]},{d:18,temp:221,deco:false}]});
  const c=diveV1({mode:1,salinity:3,time:[26,5,20,8,0,0],duration:600,max:8,avg:4,tMin:150,atm:1013,gf:[40,85],samples:[{d:8,temp:150}]});
  let sim=computer('D01-6A',{3:c,7:b,9:a});
  let ctx=context();
  await drv.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,3);
  let d=ctx.dives[0];
  assert.strictEqual(d.fp,'1a051c0e1a1e');
  assert.strictEqual(d.start,'2026-05-28T14:26');
  assert.strictEqual(d.duration,2400);
  near(d.maxDepth,30.5,0.02,'max depth');
  near(d.avgDepth,14.2,0.02,'average depth');
  assert.strictEqual(d.tMin,18.5);
  assert.strictEqual(d.mode,'oc-rec');
  assert.strictEqual(d.water,'salt');
  assert.strictEqual(d.surfP,1.013);
  assert.deepStrictEqual(d.gf,[40,85]);
  assert.deepStrictEqual(d.gases,[{o2:32,he:0},{o2:50,he:0}]);
  assert.strictEqual(d.serial,'123456');
  assert.strictEqual(d.fw,'D01-6A');
  assert.deepStrictEqual(d.samples.map(s=>s.t),[10,20,30,40,50,110]);
  near(d.samples[2].d,30.5,0.02,'sample depth');
  assert.strictEqual(d.samples[0].temp,20);
  assert.strictEqual(d.samples[0].gas,0);
  assert.strictEqual(d.samples[3].gas,1);
  assert.strictEqual(d.samples[1].gas,undefined);
  assert.strictEqual(d.samples[1].deco,false);
  assert.strictEqual(d.samples[3].deco,true);
  assert.strictEqual(d.samples[4].deco,undefined);
  assert.strictEqual(d.decoSec,10);
  d=ctx.dives[1];
  assert.strictEqual(d.start,'2026-05-27T09:05');
  assert.strictEqual(d.mode,'ccr');
  assert.strictEqual(d.water,'fresh');
  assert.strictEqual(d.surfP,0.98);
  assert.deepStrictEqual(d.gases,[{o2:21,he:35}]);
  near(d.maxDepth,18,0.02,'max depth');
  assert.strictEqual(ctx.dives[2].mode,'gauge');
  assert.strictEqual(ctx.dives[2].gases,undefined);
  assert.ok(ctx.lines.includes('Downloading dive 3 of 3…'));

  /* stopping at a dive already in the logbook, before its profile is fetched */
  sim=computer('D01-6A',{3:c,7:b,9:a});
  ctx=context(['1a051b090500']);
  await drv.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,1);
  assert.strictEqual(sim.seen.filter(x=>x==='c003').length,1,'only one profile fetched');

  /* a garbled answer is refused */
  sim=computer('D01-6A',{3:c,7:b,9:a},{corrupt:(g,cmd)=>g===0xC0&&cmd===3});
  ctx=context();
  await assert.rejects(drv.download(sim.port,ctx),/garbled/);
  assert.strictEqual(ctx.dives.length,0);
  assert.throws(()=>drv.unframe(Uint8Array.from([0xA1,1,1,0,0x00]),0xA1,1,1,6),/garbled/);
  assert.throws(()=>drv.unframe(drv.frame(0xA1,2,1,[]),0xA1,1,1,6),/unexpected/);

  /* older firmware: dives numbered 1..n, the original log format */
  const e=diveV0({mode:0,time:[25,8,2,10,15,0],duration:1500,max:22,tMin:170,atm:1005,samples:[
    {d:8,temp:190},{d:22,temp:170,alarm:true,cns:500},{d:4,temp:180}]});
  const f=diveV0({mode:2,time:[25,8,1,16,40,0],duration:90,max:12,tMin:210,atm:1005,samples:[{d:12,temp:210}]});
  sim=computer('D01-5C',{1:f,2:e});
  ctx=context();
  await drv.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,2);
  d=ctx.dives[0];
  assert.strictEqual(d.fp,'1908020a0f00');
  assert.strictEqual(d.start,'2025-08-02T10:15');
  assert.strictEqual(d.duration,1500);
  near(d.maxDepth,22,0.02,'max depth');
  assert.strictEqual(d.tMin,17);
  assert.strictEqual(d.surfP,1.005);
  assert.strictEqual(d.water,'salt');
  assert.strictEqual(d.gf,undefined);
  assert.deepStrictEqual(d.samples.map(s=>s.t),[20,40,60]);
  assert.strictEqual(d.samples[1].temp,17);
  near(d.samples[1].d,22,0.02,'sample depth');
  assert.strictEqual(ctx.dives[1].mode,'free');
  assert.strictEqual(ctx.dives[1].start,'2025-08-01T16:40');
  assert.ok(!sim.seen.includes('c005'),'old firmware is not asked for a dive count');

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
