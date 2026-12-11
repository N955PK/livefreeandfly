/* Self-test for the Deepblu Cosmiq+ reader: a simulated computer answers through a SlateDC.Port. Run: node deepblu.test.js */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const drv=require('../../dc/deepblu.js');
const B=DC.B;

/* ---- a logbook built by hand */
function header(o){
  const h=new Uint8Array(36);
  h[2]=o.kind;h[3]=o.o2;
  h[4]=o.surface&255;h[5]=(o.surface>>8)|0xE0;            /* the top three bits are not part of the pressure */
  h[6]=o.y&255;h[7]=o.y>>8;h[8]=o.d;h[9]=o.mo;h[10]=o.mi;h[11]=o.h;
  h[12]=o.len&255;h[13]=o.len>>8;
  h[22]=o.max&255;h[23]=o.max>>8;
  h[26]=o.step;
  return h;
}
function profile(rows){
  const p=[];
  for(const r of rows){if(!r){p.push(255,255,255,255);continue}p.push(r[0]&255,r[0]>>8,r[1]&255,r[1]>>8)}
  return Uint8Array.from(p);
}
/* pressure in millibar for a depth in salt water under 1013 millibar */
const mb=m=>Math.round(1013+m*1025*9.80665/100);
const dives=[   /* newest first, as the computer numbers them */
  {h:header({kind:2,o2:32,surface:1013,y:2026,mo:5,d:28,h:14,mi:26,len:41,max:mb(18.3),step:20}),
   p:profile([[215,mb(5)],[203,mb(18.3)],null,[198,mb(9.1)]])},
  {h:header({kind:4,o2:21,surface:1013,y:2026,mo:5,d:27,h:9,mi:5,len:95,max:mb(12),step:1}),
   p:profile([[240,mb(6)],[236,mb(12)],[238,mb(2)]])},
  {h:header({kind:3,o2:21,surface:1013,y:2025,mo:12,d:31,h:23,mi:59,len:10,max:mb(30),step:10}),
   p:profile([[100,mb(30)]])}
];

/* ---- the simulated computer */
function computer(opt={}){
  const port=new DC.Port(async bytes=>{
    const text=String.fromCharCode(...bytes);
    assert(/^#[0-9A-F]+\n$/.test(text),'a command is a line of upper-case hex');
    const raw=B.unhex(text.slice(1,-1));
    assert.strictEqual(raw.reduce((a,x)=>a+x,0)&255,0,'the command adds up to zero');
    assert.strictEqual(raw[2],2*(raw.length-3));
    const cmd=raw[0],arg=raw[3];
    const say=(c,payload)=>{
      const line=drv.encode('$',c,payload);
      if(opt.corrupt&&c===opt.corrupt)line[8]=line[8]===0x30?0x31:0x30;   /* one digit of the payload */
      /* now and then a line arrives in two packets */
      if(opt.split&&line.length>10){port.feed(line.slice(0,7));port.feed(line.slice(7))}else port.feed(line);
    };
    const run=(c,data)=>{for(let o=0;o<data.length;o+=6)say(c,data.subarray(o,o+6))};
    port.asked.push(cmd);
    if(cmd===0x58)say(cmd,[0xC0|9]);
    else if(cmd===0x5A)say(cmd,[0x78,0x56,0x34,0x12,0xAB,0xCD]);
    else if(cmd===0x40)say(cmd,[dives.length]);
    else if(cmd===0x41){say(cmd,[36]);run(0x42,dives[arg-1].h)}
    else if(cmd===0x43){const p=dives[arg-1].p;say(cmd,[p.length>>8,p.length&255]);run(0x44,p)}
    else assert.fail('unknown command');
  },{name:'COSMIQ'});
  port.asked=[];
  return port;
}
function context(known){
  const c={model:'Cosmiq+',dives:[],lines:[],known:fp=>fp===known,dive:d=>c.dives.push(d),progress:t=>c.lines.push(t),log:()=>{},cancelled:()=>false};
  return c;
}
const near=(a,b,eps=0.011)=>assert(Math.abs(a-b)<=eps,a+' is not '+b);

(async()=>{
  /* recognising the computer */
  assert.strictEqual(DC.pick({name:'COSMIQ'}).model,'Cosmiq+');
  assert.strictEqual(DC.pick({name:'cosmiq'}).driver.id,'deepblu');
  assert.strictEqual(DC.pick({name:'COSMIQ2'}),null);
  assert.strictEqual(DC.pick({name:'My COSMIQ'}),null);

  /* the line format: command 0x41, one byte of payload */
  assert.strictEqual(String.fromCharCode(...drv.encode('#',0x41,[1])),'#41BC0201\n');

  /* a whole download */
  let io=computer({split:true}),ctx=context(null);
  await drv.download(io,ctx);
  assert.strictEqual(ctx.dives.length,3);
  const [a,b,c]=ctx.dives;
  assert.strictEqual(a.fp,'ea071c051a0e');
  assert.strictEqual(a.start,'2026-05-28T14:26');
  assert.strictEqual(a.duration,41*60);
  assert.strictEqual(a.mode,'oc-rec');
  assert.deepStrictEqual(a.gases,[{o2:32,he:0}]);
  near(a.maxDepth,18.3);
  near(a.surfP,1.013,1e-9);
  assert.strictEqual(a.tMin,19.8);
  assert.strictEqual(a.serial,String(0x12345678));
  assert.strictEqual(a.fw,'9');
  assert.deepStrictEqual(a.samples.map(s=>s.t),[20,40,60]);       /* the empty slot is skipped and takes no time */
  near(a.samples[0].d,5);near(a.samples[1].d,18.3);near(a.samples[2].d,9.1);
  assert.deepStrictEqual(a.samples.map(s=>s.temp),[21.5,20.3,19.8]);

  assert.strictEqual(b.start,'2026-05-27T09:05');
  assert.strictEqual(b.mode,'free');
  assert.strictEqual(b.duration,95);                               /* freedives are timed in seconds */
  assert.strictEqual(b.gases,undefined);
  near(b.maxDepth,12);
  assert.deepStrictEqual(b.samples.map(s=>s.t),[1,2,3]);

  assert.strictEqual(c.start,'2025-12-31T23:59');
  assert.strictEqual(c.mode,'gauge');
  assert.strictEqual(c.duration,600);
  near(c.maxDepth,30);

  /* stopping at a dive already in the logbook: its profile and anything older are not asked for */
  io=computer();ctx=context(b.fp);
  await drv.download(io,ctx);
  assert.deepStrictEqual(ctx.dives.map(d=>d.fp),[a.fp]);
  assert.strictEqual(io.asked.filter(x=>x===0x41).length,2);
  assert.strictEqual(io.asked.filter(x=>x===0x43).length,1);

  /* the newest dive is known: nothing to do */
  io=computer();ctx=context(a.fp);
  await drv.download(io,ctx);
  assert.strictEqual(ctx.dives.length,0);

  /* a garbled line is refused */
  io=computer({corrupt:0x44});ctx=context(null);
  await assert.rejects(drv.download(io,ctx),/garbled/);
  assert.strictEqual(ctx.dives.length,0);
  io=computer({corrupt:0x42});ctx=context(null);
  await assert.rejects(drv.download(io,ctx),/garbled/);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
