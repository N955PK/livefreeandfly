/* Self-test for the Scubapro reader: a simulated computer on the far side of a port, with a hand-built log of three dives. */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const drv=require('../../dc/scubapro.js');

const le16=v=>[v&255,v>>8&255],le32=v=>[v&255,v>>>8&255,v>>>16&255,v>>>24&255],be16=v=>[v>>8&255,v&255];

/* ---- building a dive the way the computer stores it */
function header(o){
  const h=new Uint8Array(84);
  h.set([0xA5,0xA5,0x5A,0x5A],0);
  h.set(le32(o.stamp),8);
  h[16]=o.zone&255;
  h.set(le16(o.maxMbar),22);
  h.set(le16(o.minutes),26);
  h.set(le16(o.tMin10&0xFFFF),30);
  h.set(le32(o.settings),68);
  return h;
}
const gasBlock=(id,o2,he,p0,p1)=>[0xFB,16,32+id,...le16(o2),...le16(he),...le16(p0),...le16(p1),0,0,0,0,0,0];
function dive(o,profile){
  const d=Uint8Array.from([...header(o),...profile]);
  d.set(le32(d.length),4);
  return d;
}
/* half seconds since 2000, from a UTC time */
const stamp=(y,mo,d,h,mi)=>(Date.UTC(y,mo-1,d,h,mi)/1000-946684800)*2;

/* Dive A (oldest): salt water, air only, no tank sender, clock one hour ahead of UTC. Gas block at the end. */
const A=dive({stamp:stamp(2026,5,27,9,0),zone:4,maxMbar:1845,minutes:31,tMin10:172,settings:0x100000},[
  0xF1,...be16(500),        // depth, full reading: this is the surface
  0xF3,...be16(50),         // temperature, full: 20.0 °C
  0,                        // depth unchanged
  50,                       // 50 steps of 2 mbar down -> 0.98 m in salt water
  0xBE,                     // temperature -2 -> 19.2 °C
  0x7F&-20,                 // 20 steps up -> 0.59 m
  0xC2,                     // two samples with nothing new
  ...gasBlock(0,21,0,0,0)
]);
/* Dive B: fresh water, nitrox 32 with a tank sender and a 50% deco gas, clock two hours behind UTC. Gas blocks first. */
const B=dive({stamp:stamp(2026,5,28,16,26),zone:-8,maxMbar:3120,minutes:49,tMin10:-15,settings:0},[
  ...gasBlock(0,32,0,207*128,55*128),
  ...gasBlock(1,50,0,0,0),
  0xF1,...be16(1000),
  0xF3,...be16(45),          // 18.0 °C
  0xF4,...be16(0<<12|820),   // tank 0 at 205 bar
  60,                        // 60 steps of 2 mbar down -> 1.2 m in fresh water
  0xAC,                      // pressure -4 -> 204 bar
  60,                        // 2.4 m
  0x85,0xD3,0xF7,70,0xF8,0,90,   // remaining time, heart rate, and bearing: read past
  0xF9,0x10,                 // switch to gas 1
  0x7F&-30,                  // 1.8 m
  0xFA,1,2,3,4,5,6,7,8,      // a freediving block: read past
  0xFB,4,7,0xA5,0xA5,        // some other block: read past
  0x7F&-30                   // 1.2 m
]);
/* Dive C (newest): a gauge-mode dive with trimix declared, nothing else. */
const C=dive({stamp:stamp(2026,5,29,8,0),zone:0,maxMbar:400,minutes:5,tMin10:200,settings:0x1000},[
  ...gasBlock(2,18,45,0xFFFF,0xFFFF),
  0xF1,...be16(300),10
]);

/* ---- the simulated computer */
function computer(opt={}){
  const log=opt.log||[A,B,C],seen=[];
  const port=new DC.Port(async bytes=>{
    assert.strictEqual(bytes[0],bytes.length-1,'the first byte out is the length of the rest');
    const cmd=bytes[1],arg=bytes.subarray(2);seen.push({cmd,arg:Array.from(arg)});
    const reply=p=>setImmediate(()=>port.feed(Uint8Array.from([p.length,...p])));
    const since=()=>DC.B.u32le(arg,0);
    const stream=()=>DC.B.cat(...log.filter(d=>DC.B.u32le(d,8)>since()));
    switch(cmd){
      case 0x10:return reply([opt.model||0x32]);
      case 0x11:return reply([0x02]);
      case 0x13:return reply([0x14]);
      case 0x14:return reply(le32(20123456));
      case 0x1A:return reply(le32(123456789));
      case 0xC6:assert.deepStrictEqual(Array.from(arg.subarray(4)),[0x10,0x27,0,0]);return reply(le32(stream().length));
      case 0xC4:{
        const s=opt.spoil?opt.spoil(stream()):stream();
        reply(le32(s.length+4+(opt.wrongTotal?1:0)));
        /* long answers come 19 bytes at a time behind a counter byte that is not a length */
        const seq=[0xF7,0x14,0x27,0x3A,0x4D];
        for(let o=0,i=0;o<s.length;o+=19,i++){const part=s.subarray(o,o+19);setImmediate(()=>port.feed(Uint8Array.from([seq[i%5],...part])))}
        return;
      }
      default:assert.fail('unexpected command '+cmd);
    }
  },{name:'G2'});
  port.seen=seen;
  return port;
}
function context(known=[],store={}){
  const dives=[],lines=[];
  return{model:'G2',dives,lines,store,known:fp=>known.includes(fp),dive:d=>dives.push(d),progress:t=>lines.push(t),log:()=>{},
    cancelled:()=>false,get:k=>store[k]||null,set:(k,v)=>{store[k]=v},ask:async()=>null};
}

(async()=>{
  /* names: whole, any case, nothing else */
  assert.strictEqual(drv.match({name:'G2'}),'G2');
  assert.strictEqual(drv.match({name:'g2 tek'}),'G2 TEK');
  assert.strictEqual(drv.match({name:'Galileo 3'}),'G3');
  assert.strictEqual(drv.match({name:'HUD'}),'G2 HUD');
  assert.strictEqual(drv.match({name:'A1'}),'Aladin A1');
  assert.strictEqual(drv.match({name:'A2'}),'Aladin A2');
  assert.strictEqual(drv.match({name:'Aladin'}),'Aladin Sport Matrix');
  assert.strictEqual(drv.match({name:'Luna 2.0'}),'Luna 2.0');
  assert.strictEqual(drv.match({name:'Luna 2.0 AI'}),'Luna 2.0 AI');
  for(const n of['','G2 123','G21','Aladin Square','A3','Galileo','constructor','Petrel'])assert.strictEqual(drv.match({name:n}),null,n);
  assert.strictEqual(DC.pick({name:'G2'}).driver.id,'scubapro');

  /* a full download: newest first */
  let io=computer(),ctx=context();
  await drv.download(io,ctx);
  assert.strictEqual(ctx.dives.length,3);
  const[c,b,a]=ctx.dives;

  assert.strictEqual(b.fp,DC.B.hex(B.subarray(8,12)));
  assert.strictEqual(b.start,'2026-05-28T14:26');
  assert.strictEqual(b.duration,49*60);
  assert.strictEqual(b.maxDepth,31.2);
  assert.strictEqual(b.tMin,-1.5);
  assert.strictEqual(b.mode,'oc-rec');
  assert.strictEqual(b.water,'fresh');
  assert.deepStrictEqual(b.gases,[{o2:32,he:0},{o2:50,he:0}]);
  assert.deepStrictEqual(b.tanks,[{p0:207,p1:55}]);
  assert.strictEqual(b.serial,'20123456');
  assert.strictEqual(b.fw,'14');
  assert.deepStrictEqual(b.samples,[
    {t:0,d:0},
    {t:4,d:1.2,temp:18,p:205},
    {t:8,d:2.4,temp:18,p:204},
    {t:12,d:1.8,temp:18,p:204,gas:1},
    {t:16,d:1.2,temp:18,p:204}
  ]);

  assert.strictEqual(a.start,'2026-05-27T10:00');
  assert.strictEqual(a.duration,31*60);
  assert.strictEqual(a.maxDepth,18);
  assert.strictEqual(a.tMin,17.2);
  assert.strictEqual(a.water,'salt');
  assert.deepStrictEqual(a.gases,[{o2:21,he:0}]);
  assert.strictEqual(a.tanks,undefined);
  assert.deepStrictEqual(a.samples,[
    {t:0,d:0},
    {t:4,d:0,temp:20},
    {t:8,d:0.98,temp:20},
    {t:12,d:0.59,temp:19.2},
    {t:16,d:0.59,temp:19.2},
    {t:20,d:0.59,temp:19.2}
  ]);

  assert.strictEqual(c.start,'2026-05-29T08:00');
  assert.strictEqual(c.mode,'gauge');
  assert.strictEqual(c.maxDepth,4);
  assert.deepStrictEqual(c.gases,[{o2:18,he:45}]);
  assert.strictEqual(c.tanks,undefined);
  assert.deepStrictEqual(c.samples,[{t:0,d:0},{t:4,d:0.2}]);

  /* a freedive is sampled every second */
  const F=dive({stamp:stamp(2026,6,1,8,0),zone:0,maxMbar:900,minutes:1,tMin10:200,settings:0x1080},[0xF1,...be16(300),50,50]);
  const f=drv.parse(F);
  assert.strictEqual(f.mode,'free');
  assert.deepStrictEqual(f.samples.map(s=>s.t),[0,1,2]);

  /* the newest dive is remembered, and while it is still in the logbook only newer dives are asked for */
  const fpC=DC.B.hex(C.subarray(8,12)),fpB=DC.B.hex(B.subarray(8,12));
  assert.strictEqual(ctx.store['newest:20123456'],fpC);
  io=computer();ctx=context([fpC],{'newest:20123456':fpC});
  await drv.download(io,ctx);
  assert.strictEqual(ctx.dives.length,0);
  assert.deepStrictEqual(io.seen.find(x=>x.cmd===0xC6).arg.slice(0,4),Array.from(C.subarray(8,12)));
  assert.ok(!io.seen.some(x=>x.cmd===0xC4),'nothing is fetched when nothing is new');

  /* stopping at a dive already in the logbook */
  io=computer();ctx=context([fpB]);
  await drv.download(io,ctx);
  assert.deepStrictEqual(ctx.dives.map(d=>d.fp),[fpC]);
  assert.deepStrictEqual(io.seen.find(x=>x.cmd===0xC6).arg.slice(0,4),[0,0,0,0]);

  /* a remembered dive that has since been deleted: everything is fetched again */
  io=computer();ctx=context([],{'newest:20123456':fpC});
  await drv.download(io,ctx);
  assert.strictEqual(ctx.dives.length,3);

  /* Damage. This link has no checksum, so what can be caught is sizes that do not agree. */
  const fails=async(opt,re)=>{const x=context();await assert.rejects(drv.download(computer(opt),x),re);return x};
  await fails({wrongTotal:true},/unexpected/);
  let x=await fails({spoil:s=>{const t=s.slice();t[A.length+4]^=0x40;return t}},/could not be read/);   // a dive's own length
  assert.strictEqual(x.dives.length,0);
  x=await fails({spoil:s=>{const t=s.slice();t[A.length+84]=0xFC;return t}},/could not be read/);         // a record of no known kind
  assert.deepStrictEqual(x.dives.map(d=>d.fp),[fpC]);
  await fails({log:[dive({stamp:5,zone:0,maxMbar:1,minutes:1,tMin10:0,settings:0},[0xF1,1])]},/could not be read/);   // a record cut short
  await fails({model:0x11},/not supported/);

  /* a computer that goes quiet */
  const dead=new DC.Port(async()=>{},{name:'G2'});
  const read=dead.read.bind(dead);dead.read=()=>read(20);
  await assert.rejects(drv.download(dead,context()),/stopped answering/);

  /* stopping when the dialog is closed */
  ctx=context();ctx.cancelled=()=>true;
  await drv.download(computer(),ctx);
  assert.strictEqual(ctx.dives.length,0);
  assert.strictEqual(ctx.store['newest:20123456'],undefined);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
