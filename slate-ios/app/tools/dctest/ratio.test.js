/* Self-test for the Ratio reader: a simulated iX3M 2 on the other end of a port, with a logbook built by hand.
   Run with: node ratio.test.js */
'use strict';
process.env.TZ='Europe/Rome';   /* older firmware stores no time zone, so the reader falls back on this device's */
const assert=require('assert');
const DC=require('../../dc/core.js');
const ratio=require('../../dc/ratio.js');
const B=DC.B,C=DC.C;

const put16=(a,o,v)=>{a[o]=v&255;a[o+1]=v>>8&255};
const put32=(a,o,v)=>{put16(a,o,v&0xFFFF);put16(a,o+2,v>>>16)};
const since2008=iso=>Date.parse(iso+':00Z')/1000-ratio.EPOCH_2008;

/* ---- the logbook, written to the layout the computer uses */
function entry(o){
  const h=new Uint8Array(54);
  put16(h,1,o.count);put32(h,7,o.when);put16(h,11,o.surface);h[34]=o.fresh?1:0;put32(h,42,o.fw);h[48]=o.zone||0;
  return h;
}
function sample(size,o){
  const s=new Uint8Array(size).fill(0);
  put32(s,2,o.t);put16(s,6,o.depth);put16(s,8,o.temp&0xFFFF);s[10]=o.o2;s[11]=o.he||0;
  s[14]=o.algo||0;s[15]=o.gfHigh||0;s[16]=o.gfLow||0;s[18]=o.mode||0;put16(s,19,o.setpoint||0);
  put16(s,21,o.stop||0);put16(s,29,o.cns||0);
  if(size===64){
    s[47]=o.tank===undefined?0x80:o.tank;      /* 0x80: no transmitter */
    s[49]=(o.bar||0)&255;put16(s,50,0xFFFF);
    put16(s,52,o.kind!==undefined?o.kind:o.bar>255?0x8020:o.bar!==undefined?0x8000:0);
  }
  return s;
}
const FW4=41203007,FW3=30512001;   /* 4.12.3 and 3.5.12 */

/* dive 12, the newest: trimix with a switch to nitrox 50, a deco stop, a transmitter on tank 3, firmware 4, UTC+2 */
const d12={
  head:{when:since2008('2026-05-28T12:26'),surface:10132,fw:FW4,zone:34},
  size:64,
  samples:[
    {t:10,depth:52,temp:214,o2:21,he:35,algo:2,gfHigh:85,gfLow:40,tank:0x03,bar:207},
    {kind:1,t:0,depth:0,temp:0,o2:0},                                           /* a position fix: not a sample */
    {t:20,depth:181,temp:201,o2:21,he:35,algo:2,gfHigh:85,gfLow:40,tank:0x03,bar:300},
    {t:30,depth:312,temp:185,o2:21,he:35,algo:2,gfHigh:85,gfLow:40,tank:0x03,bar:190,stop:60},
    {t:40,depth:210,temp:186,o2:50,he:0,algo:2,gfHigh:85,gfLow:40,tank:0x43,bar:0,stop:30},   /* signal lost */
    {t:50,depth:61,temp:-12,o2:50,he:0,algo:2,gfHigh:85,gfLow:40,tank:0x03,bar:55}
  ]};
/* dive 11: recorded on firmware 3 but handed out by firmware 4 (64-byte samples, no zone), fresh water, nitrox 32 */
const d11={
  head:{when:since2008('2026-01-10T09:00'),surface:9800,fw:FW3,fresh:true},
  size:64,
  samples:[
    {t:5,depth:30,temp:120,o2:32,algo:0,gfHigh:90,gfLow:30,tank:0x21,bar:100},  /* 300 bar transmitter: doubled */
    {t:10,depth:155,temp:110,o2:32,algo:0,gfHigh:90,gfLow:30,tank:0x21,bar:95},
    {t:15,depth:20,temp:115,o2:32,algo:0,gfHigh:90,gfLow:30,tank:0x21,bar:90},
    {t:20,depth:0,temp:118,o2:32,algo:0,gfHigh:90,gfLow:30,tank:0x21,bar:90}
  ]};
/* dive 9, the oldest (10 is unreadable): closed circuit under VPM */
const d9={
  head:{when:since2008('2025-12-01T08:30'),surface:10000,fw:FW4,zone:28},
  size:64,
  samples:[
    {t:10,depth:100,temp:250,o2:21,mode:2,algo:3,gfHigh:80,gfLow:20,setpoint:1300},
    {t:20,depth:200,temp:240,o2:21,mode:2,algo:3,gfHigh:80,gfLow:20,setpoint:1300}
  ]};
const book={12:d12,11:d11,9:d9};
for(const d of Object.values(book)){d.head.count=d.samples.length;d.bytes=d.samples.map(s=>sample(d.size,s))}
const fp=d=>B.hex(entry(d.head).subarray(7,11));

/* ---- the computer's side of the conversation */
function computer(opt={}){
  const o=Object.assign({model:0x92,fw:FW4,serial:123456,first:9,last:12,book,chunk:20,spoil:0,busy:0},opt);
  const sim={seen:[],spoil:o.spoil,busy:o.busy,current:null};
  let pending=new Uint8Array(0);
  const port=new DC.Port(async bytes=>{
    pending=B.cat(pending,bytes);
    while(pending.length>=2&&pending.length>=pending[1]+4){
      const n=pending[1],f=pending.subarray(0,n+4);pending=pending.slice(n+4);
      assert.strictEqual(f[0],0x55);
      assert.strictEqual(C.crc16ccitt(f.subarray(0,n+2),0xFFFF,0),B.u16be(f,n+2),'the command checksum');
      setImmediate(reply,f.slice(2,2+n));
    }
  },{name:'RATIO-123456',mtu:o.chunk});
  function answer(cmd,data,nak){
    const f=ratio.frame(nak===undefined?B.cat([cmd],data,[0x06]):Uint8Array.from([cmd,nak,0x15]));
    if(sim.spoil>0&&nak===undefined){sim.spoil--;f[f.length-1]^=0x5A}
    port.feed(Uint8Array.from([0x00,0x00]));                   /* stray bytes before the start byte are to be ignored */
    for(let i=0;i<f.length;i+=o.chunk)port.feed(f.slice(i,i+o.chunk));
  }
  function reply(c){
    sim.seen.push(B.hex(c));
    if(o.silent)return;
    if(sim.busy>0){sim.busy--;return answer(c[0],null,0x60)}
    if(c[0]===0x11&&c.length===2&&c[1]===0xED){
      const id=new Uint8Array(26);put16(id,0,o.model);put32(id,2,o.fw);put32(id,6,o.serial);return answer(0x11,id);
    }
    if(c[0]===0x78&&c.length===2&&c[1]===0x8D){
      if(o.last<o.first)return answer(0x78,null,0x58);
      const r=new Uint8Array(4);put16(r,0,o.first);put16(r,2,o.last);return answer(0x78,r);
    }
    if(c[0]===0x79&&c.length===3){
      const d=o.book[B.u16le(c,1)];
      if(!d)return answer(0x79,null,0x5F);
      sim.current=d;return answer(0x79,entry(d.head));
    }
    if(c[0]===0x7A&&c.length===3&&sim.current){
      const d=sim.current,per=o.fw>=40000000?3:1,i=B.u16le(c,1)-1,out=new Uint8Array(d.size*per).fill(0xEE);
      if(i<0||i>=d.bytes.length)return answer(0x7A,null,0x30);
      d.bytes.slice(i,i+per).forEach((s,k)=>out.set(s,k*d.size));
      return answer(0x7A,out);
    }
    answer(c[0],null,0x10);
  }
  sim.port=port;return sim;
}
function context(known){
  const c={model:'Ratio iX3M 2 / iDive 2',dives:[],lines:[],logs:[],asked:[],stop:false,
    known:f=>{c.asked.push(f);return (known||[]).includes(f)},dive:d=>c.dives.push(d),
    progress:t=>c.lines.push(t),log:t=>c.logs.push(t),cancelled:()=>c.stop,
    ask:async()=>null,get:()=>null,set:()=>{}};
  return c;
}
const near=(a,b,m)=>assert.ok(Math.abs(a-b)<1e-9,(m||'')+' '+a+' != '+b);

(async()=>{
  /* recognising the computer: as strict as the reference */
  const m=n=>ratio.match({name:n,services:[]});
  for(const n of['RATIO-123456','ratio-9','DS012345','IX5M000123','DS','RATIO-'])assert.ok(m(n),n);
  for(const n of['RATIO-12A','RATIO 123','DSX','DS-1','Ratio','IX3M123','XDS123','','Perdix 1234'])assert.strictEqual(m(n),null,n);
  assert.strictEqual(DC.pick({name:'RATIO-123456'}).driver.id,'ratio');
  assert.strictEqual(ratio.ZONES.length,42);

  /* a whole download */
  let sim=computer(),ctx=context();
  await ratio.download(sim.port,ctx);
  assert.deepStrictEqual(sim.seen,['11ed','788d','790c00','7a0100','7a0400','790b00','7a0100','7a0400','790a00','790900','7a0100']);
  assert.strictEqual(ctx.dives.length,3);
  assert.deepStrictEqual(ctx.asked,[fp(d12),fp(d11),fp(d9)]);
  assert.strictEqual(ctx.lines[1],'Downloading dive 1 of 4…');

  let d=ctx.dives[0];
  assert.strictEqual(d.fp,fp(d12));assert.strictEqual(d.fp.length,8);
  assert.strictEqual(d.start,'2026-05-28T14:26');          /* 12:26 UTC, computer set to UTC+2 */
  assert.strictEqual(d.duration,50);near(d.maxDepth,31.2);near(d.tMin,-1.2);
  assert.strictEqual(d.mode,'oc-tec');assert.strictEqual(d.water,'salt');near(d.surfP,1.0132);
  assert.deepStrictEqual(d.gases,[{o2:21,he:35},{o2:50,he:0}]);
  assert.deepStrictEqual(d.tanks,[{p0:207,p1:55}]);
  assert.deepStrictEqual(d.gf,[40,85]);assert.strictEqual(d.decoSec,20);
  assert.strictEqual(d.serial,'123456');assert.strictEqual(d.fw,'4.12.3');
  assert.deepStrictEqual(d.samples,[
    {t:10,d:5.2,temp:21.4,deco:false,p:207},
    {t:20,d:18.1,temp:20.1,deco:false,p:300},
    {t:30,d:31.2,temp:18.5,deco:true,p:190},
    {t:40,d:21,temp:18.6,gas:1,deco:true},
    {t:50,d:6.1,temp:-1.2,deco:false,p:55}]);

  d=ctx.dives[1];
  assert.strictEqual(d.start,'2026-01-10T10:00');          /* no zone stored: 09:00 UTC on this device's clock (Rome) */
  assert.strictEqual(d.duration,20);near(d.maxDepth,15.5);near(d.tMin,11);
  assert.strictEqual(d.mode,'oc-rec');assert.strictEqual(d.water,'fresh');near(d.surfP,0.98);
  assert.deepStrictEqual(d.gases,[{o2:32,he:0}]);assert.deepStrictEqual(d.tanks,[{p0:200,p1:180}]);
  assert.deepStrictEqual(d.gf,[30,90]);assert.strictEqual(d.decoSec,0);
  assert.strictEqual(d.samples.length,4);assert.strictEqual(d.samples[1].p,190);
  assert.ok(d.samples.every(s=>s.gas===undefined));

  d=ctx.dives[2];
  assert.strictEqual(d.start,'2025-12-01T07:30');          /* UTC-1 */
  assert.strictEqual(d.mode,'ccr');assert.strictEqual(d.gf,undefined);assert.strictEqual(d.tanks,undefined);
  assert.strictEqual(d.samples.length,2);assert.strictEqual(d.samples[0].p,undefined);

  /* a logbook entry and 54-byte samples as firmware 3 hands them out, one sample per request */
  const old={head:Object.assign({},d11.head),size:54,samples:d11.samples};
  old.head.count=4;old.bytes=old.samples.map(s=>sample(54,s));
  sim=computer({fw:FW3,first:1,last:1,book:{1:old},model:0x83});ctx=context();
  await ratio.download(sim.port,ctx);
  assert.deepStrictEqual(sim.seen.slice(2),['790100','7a0100','7a0200','7a0300','7a0400']);
  d=ctx.dives[0];
  assert.strictEqual(d.start,'2026-01-10T10:00');near(d.maxDepth,15.5);assert.strictEqual(d.duration,20);
  assert.strictEqual(d.tanks,undefined);assert.strictEqual(d.fw,'3.5.12');assert.strictEqual(d.samples.length,4);

  /* stopping at a dive Slate already has, before its samples are fetched */
  sim=computer();ctx=context([fp(d11)]);
  await ratio.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,1);assert.strictEqual(ctx.dives[0].fp,fp(d12));
  assert.strictEqual(sim.seen[sim.seen.length-1],'790b00');

  /* an empty logbook is not an error */
  sim=computer({first:1,last:0});ctx=context();
  await ratio.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,0);

  /* cancelling */
  sim=computer();ctx=context();ctx.dive=x=>{ctx.dives.push(x);ctx.stop=true};
  await ratio.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,1);

  /* a damaged answer and a busy computer are each asked again, and the download still comes out right */
  sim=computer({spoil:1,busy:1});ctx=context();
  await ratio.download(sim.port,ctx);
  assert.deepStrictEqual(sim.seen.slice(0,4),['11ed','11ed','11ed','788d']);
  assert.strictEqual(ctx.dives.length,3);assert.deepStrictEqual(ctx.dives[0].tanks,[{p0:207,p1:55}]);

  /* a checksum that never comes out right is refused, after ten tries */
  sim=computer({spoil:1e9});ctx=context();
  await assert.rejects(ratio.download(sim.port,ctx),/damaged/);
  assert.strictEqual(sim.seen.length,10);assert.strictEqual(ctx.dives.length,0);

  /* a refusal other than busy is not retried */
  sim=computer({book:{12:d12,11:d11,9:d9}});sim.port.out=(orig=>async b=>{if(b[2]===0x7A)b=ratio.frame(Uint8Array.from([0x7A,0xFF,0xFF]));return orig(b)})(sim.port.out);
  ctx=context();
  await assert.rejects(ratio.download(sim.port,ctx),/refused/);
  assert.strictEqual(sim.seen.filter(x=>x.startsWith('7a')).length,1);

  /* samples that go back in time are refused */
  const bad=B.cat(entry(Object.assign({},d9.head)),sample(64,{t:20,depth:1,temp:1,o2:21}),sample(64,{t:10,depth:1,temp:1,o2:21}));
  assert.throws(()=>ratio.parse(bad,{model:0x92}),/out of order/);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
