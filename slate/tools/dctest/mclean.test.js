/* Self-test for the McLean Extreme reader: a simulated computer answers through a SlateDC.Port. Run: node mclean.test.js */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const drv=require('../../dc/mclean.js');
const B=DC.B;
Object.assign(drv.timing,{gap:0,settle:0,wait:150,tries:3});

/* ---- a logbook built by hand */
const T0=833293560;                                   /* 2026-05-28 14:26:00, counted from 2000 */
const mb=(m,density)=>Math.round(1013+m*density*9.80665/100);
const le16=(a,o,v)=>{a[o]=v&255;a[o+1]=v>>8};
const le32=(a,o,v)=>{a[o]=v&255;a[o+1]=v>>8&255;a[o+2]=v>>16&255;a[o+3]=v>>>24};
function dive(o){
  const n=o.samples.length,d=new Uint8Array(drv.HEADER+4*n);
  o.gases.forEach((g,i)=>{d[1+2*i]=g[0];d[2+2*i]=g[1]});
  d[0x13]=70;d[0x14]=120;                             /* set points */
  le16(d,0x1E,1013);d[0x23]=o.water;d[0x2C]=o.mode;
  le32(d,0x2D,o.start);le32(d,0x2D+0x0C,o.start+o.len);
  d[0x2D+0x10]=o.tmin;d[0x2D+0x11]=o.tmax;
  le16(d,0x2D+0x16,mb(o.max,o.density));le16(d,0x2D+0x18,mb(o.avg,o.density));
  le16(d,0x5C,n);
  o.samples.forEach((s,i)=>{const p=drv.HEADER+4*i;le16(d,p,Math.round(s[0]*10));d[p+2]=s[1];d[p+3]=s[2]<<2|(s[3]||0)});
  return d;
}
const gases=[[21,0],[50,0],[18,45],[100,0]];
const log=[   /* oldest first, as the computer numbers them */
  dive({start:T0-86400*2,len:600,water:0,density:1000,mode:3,tmin:9,tmax:11,max:30,avg:20,gases,samples:[[30,9,0]]}),
  dive({start:T0-86400,len:1200,water:1,density:1020,mode:0,tmin:17,tmax:19,max:12.5,avg:8,gases,samples:[[5,19,0],[12.5,17,0],[3,18,0]]}),
  dive({start:T0,len:2940,water:2,density:1030,mode:1,tmin:14,tmax:22,max:45.2,avg:21.3,gases,
        samples:[[10,22,2],[45.2,14,2],[21,15,1],[6,18,3],[6,19,3],[3,20,1]]})
];
const fpOf=d=>B.hex(d.subarray(0x2D,0x31));

/* ---- the simulated computer */
function computer(opt={}){
  let buf=new Uint8Array(0);
  const port=new DC.Port(async bytes=>{
    assert(bytes.length<=244);
    buf=B.cat(buf,bytes);
    if(buf.length<11)return;
    const n=B.u32le(buf,2);
    if(buf.length<n+11)return;
    const msg=buf;buf=new Uint8Array(0);
    assert.strictEqual(msg.length,n+11);
    assert.strictEqual(msg[0],0x7E);assert.strictEqual(msg[1],0);
    assert.strictEqual(B.u16be(msg,n+7),drv.check(msg.subarray(1,n+7)));
    assert.strictEqual(msg[n+9]|msg[n+10],0);
    const cmd=msg[6];port.asked.push(cmd);
    const say=(payload,spoil)=>{
      const f=drv.frame(cmd,payload);
      if(spoil)f[f.length-4]^=0x40;
      const all=opt.noise?B.cat([0x00,0x55],f):f;
      for(let o=0;o<all.length;o+=20)port.feed(all.slice(o,o+20));
    };
    if(cmd===0xAD)say([0x2A,0x01,0,0]);
    else if(cmd===0x91)say(B.bytes('EX-00417'));
    else if(cmd===0xA0){const c=new Uint8Array(drv.COMPUTER);le16(c,0x19,log.length);say(c)}
    else if(cmd===0xA3){
      const d=log[B.u16le(msg,7)];
      say(d.subarray(0,drv.HEADER));
      /* the samples come in more than one message */
      const rest=d.subarray(drv.HEADER);
      for(let o=0;o<rest.length;o+=8)say(rest.subarray(o,o+8),opt.corrupt&&o>0);
    }
    else if(cmd===0xAA)port.closed=true;
    else assert.fail('unknown command');
  },{name:'McLean Extreme'});
  port.asked=[];
  return port;
}
function context(known){
  const c={model:'Extreme',dives:[],known:fp=>fp===known,dive:d=>c.dives.push(d),progress:()=>{},log:()=>{},cancelled:()=>false};
  return c;
}
const near=(a,b,eps=0.011)=>assert(Math.abs(a-b)<=eps,a+' is not '+b);

(async()=>{
  assert.strictEqual(DC.pick({name:'McLean Extreme'}).model,'Extreme');
  assert.strictEqual(DC.pick({name:'MCLEAN EXTREME'}).driver.id,'mclean');
  assert.strictEqual(DC.pick({name:'McLean Extreme 2'}),null);
  assert.strictEqual(DC.pick({name:'McLean'}),null);

  /* the check value shifts once per byte: these are worked by hand */
  assert.strictEqual(drv.check([1,2]),0x0000);
  assert.strictEqual(drv.check([1]),0x0200);
  assert.strictEqual(drv.check([0x80]),0x1021);
  assert.deepStrictEqual(Array.from(drv.frame(0xAA)),[0x7E,0,0,0,0,0,0xAA,0x44,0x21,0,0]);

  let io=computer({noise:true}),ctx=context(null);
  await drv.download(io,ctx);
  assert(io.closed);
  assert.strictEqual(ctx.dives.length,3);
  const [a,b,c]=ctx.dives;
  assert.strictEqual(a.fp,fpOf(log[2]));
  assert.strictEqual(a.fp,'f80cab31');
  assert.strictEqual(a.start,'2026-05-28T14:26');
  assert.strictEqual(a.duration,2940);
  near(a.maxDepth,45.2);near(a.avgDepth,21.3);
  assert.strictEqual(a.tMin,14);
  assert.strictEqual(a.mode,'oc-tec');
  assert.strictEqual(a.water,'salt');
  near(a.surfP,1.013,1e-9);
  assert.strictEqual(a.serial,'EX-00417');
  assert.strictEqual(a.fw,'298');
  /* gases in the order first breathed: table slots 2, 1, 3 */
  assert.deepStrictEqual(a.gases,[{o2:18,he:45},{o2:50,he:0},{o2:100,he:0}]);
  assert.deepStrictEqual(a.samples.map(s=>s.t),[10,20,30,40,50,60]);
  assert.deepStrictEqual(a.samples.map(s=>s.d),[10,45.2,21,6,6,3]);
  assert.deepStrictEqual(a.samples.map(s=>s.temp),[22,14,15,18,19,20]);
  assert.deepStrictEqual(a.samples.map(s=>s.gas),[undefined,undefined,1,2,undefined,1]);

  assert.strictEqual(b.start,'2026-05-27T14:26');
  assert.strictEqual(b.mode,'oc-rec');
  assert.strictEqual(b.water,'salt');
  near(b.maxDepth,12.5);
  assert.deepStrictEqual(b.gases,[{o2:21,he:0}]);
  assert.strictEqual(b.tMin,17);

  assert.strictEqual(c.mode,'gauge');
  assert.strictEqual(c.water,'fresh');
  near(c.maxDepth,30);
  assert.strictEqual(c.duration,600);

  /* stopping at a dive already in the logbook */
  io=computer();ctx=context(fpOf(log[1]));
  await drv.download(io,ctx);
  assert.deepStrictEqual(ctx.dives.map(d=>d.fp),[fpOf(log[2])]);
  assert.strictEqual(io.asked.filter(x=>x===0xA3).length,2);
  assert(io.closed);

  /* a spoiled check value is refused, and the session is still closed */
  io=computer({corrupt:true});ctx=context(null);
  await assert.rejects(drv.download(io,ctx),/garbled/);
  assert.strictEqual(ctx.dives.length,0);
  assert(io.closed);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
