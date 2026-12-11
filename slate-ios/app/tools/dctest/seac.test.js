/* Self-test for the Seac Tablet reader: a simulated computer with a ring of memory holding hand-built dives answers the
   driver over a port, in Bluetooth-sized pieces, and the dives that come out are checked. */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const drv=require('../../dc/seac.js');
const B=DC.B;

const le=(v,n)=>Array.from({length:n},(_,i)=>(v>>>(8*i))&255);
const be32=v=>[v>>>24&255,v>>>16&255,v>>>8&255,v&255];
const BEGIN=0x0A0000,END=0x400000,SIZE=END-BEGIN;

/* a 64-byte record: the dive's number first, the kind third from last, a CRC to finish */
function record(id,type,fill){
  const r=new Uint8Array(64);
  r.set(le(id,4),0);if(fill)fill(r);r[61]=type;
  const c=drv.crc(r.subarray(0,62));r[62]=c>>8;r[63]=c&255;
  return r;
}
function dive(o){
  const one=record(o.id,0xCF,r=>{
    r[0x0A]=o.zone;r[0x0B]=o.utc[3];r[0x0C]=o.utc[4];r[0x0D]=o.utc[5];r[0x0E]=o.utc[2];r[0x0F]=o.utc[1];r[0x10]=o.utc[0];
    r[0x26]=o.mode});
  const two=record(o.id,0xC0,r=>{
    r.set(le(o.samples.length,4),0x04);
    r.set(le(o.max,2),0x22);r.set(le(o.duration,4),0x24);r.set(le(o.tMax,2),0x28);r.set(le(o.tMin,2),0x2A);r.set(le(o.avg,2),0x32)});
  const rest=o.samples.map(s=>record(o.id,0xAA,r=>{
    r.set(le(s.t,4),4);r.set(le(s.d,2),8);r.set(le(s.temp,2),0x0A);r[0x0C]=s.o2;
    r.set(le(s.stop||0,2),0x0E);r.set(le(s.stopTime||0,2),0x10);r.set(le(s.ndl||0,2),0x12);r.set(le(s.p||0,2),0x14);
    r[0x3B]=o.gf[1];r[0x3C]=o.gf[0]}));
  return B.cat(one,two,...rest);
}

/* the simulated computer. `dives` are laid into the ring one after another from `at`, oldest first, each followed by `gap`
   bytes of padding. */
function computer(dives,opt={}){
  const mem=new Uint8Array(SIZE).fill(0xFF);
  const put=(addr,bytes)=>{for(let i=0;i<bytes.length;i++)mem[(addr-BEGIN+i)%SIZE]=bytes[i]};
  const where={};
  let at=opt.at||BEGIN;
  for(const d of dives){
    where[d.id]=at;put(at,d.data);
    at=BEGIN+(at-BEGIN+d.data.length+(d.gap||0))%SIZE;
  }
  if(opt.spoil)opt.spoil(mem,where);
  const ids=dives.map(d=>d.id);
  const seen=[];let port,replies=0;
  const reply=(cmd,body,type)=>{
    const n=body.length+7,p=new Uint8Array(n+1);
    p[0]=0x55;p[1]=n>>8;p[2]=n&255;p[3]=cmd>>8;p[4]=cmd&255;p.set(body,5);p[5+body.length]=type||0x09;
    const c=drv.crc(p.subarray(0,n-1));p[n-1]=c>>8;p[n]=c&255;
    return p;
  };
  let buf=new Uint8Array(0);
  function take(){
    /* commands may arrive in pieces; wait for a whole one */
    if(buf.length===1&&buf[0]===0x61){buf=new Uint8Array(0);return}
    if(buf.length<3)return;
    const n=B.u16be(buf,1)+1;
    if(buf.length<n)return;
    const p=buf.subarray(0,n);buf=buf.slice(n);
    assert.strictEqual(B.u16be(p,n-2),drv.crc(p.subarray(0,n-2)),'command checksum');
    const cmd=B.u16be(p,3),arg=p.subarray(5,n-2);
    seen.push({cmd,arg:Array.from(arg)});
    let out;
    if(cmd===0x1833){const hw=new Uint8Array(256);hw.set(le(0x10,4),4);hw.set(le(424242,4),0x10);out=reply(cmd,hw)}
    else if(cmd===0x1834){const sw=new Uint8Array(256);sw.set(le(105,4),0x14);out=reply(cmd,sw)}
    else if(cmd===0x1850)out=reply(cmd,be32(ids[0]).concat(be32(ids[ids.length-1])));
    else if(cmd===0x1851)out=reply(cmd,be32(where[B.u32be(arg,0)]));
    else if(cmd===0x1852){
      const a=B.u32be(arg,0),len=B.u32be(arg,4);
      if(a<BEGIN||a+len>END||len>2048)out=reply(cmd,[0x04],0x30);
      else out=reply(cmd,mem.subarray(a-BEGIN,a-BEGIN+len));
    }else out=reply(cmd,[0x02],0x30);
    replies++;
    if(opt.corrupt&&opt.corrupt(replies,cmd))out[6]^=0xFF;
    /* a stray byte before the answer must be skipped, and the answer arrives in several packets */
    if(replies===1)port.feed(Uint8Array.of(0x00));
    for(let o=0;o<out.length;o+=244)port.feed(out.slice(o,o+244));
  }
  port=new DC.Port(async b=>{buf=B.cat(buf,b);take()},{name:'Tablet1234',mtu:244});
  /* waiting between tries would only slow the test down */
  port.sleep=()=>Promise.resolve();
  return {port,seen,where};
}
function context(known){
  const dives=[],lines=[],log=[];
  return {dives,lines,logged:log,model:'Seac Tablet',known:fp=>!!(known&&known.includes(fp)),dive:d=>dives.push(d),
    progress:t=>lines.push(t),log:t=>log.push(t),cancelled:()=>false};
}

/* dive 41: a long one (to need several memory reads), two gases, a deco stop, tank pressure; clock at UTC+2 */
const long=[];
for(let i=0;i<70;i++)long.push({t:(i+1)*10,d:Math.min(i,69-i)*100+150,temp:2000-i*5,o2:i<50?32:50,ndl:99,p:200-i,
  stop:i>=40&&i<43?600:0,stopTime:i>=40&&i<43?120:0});
const D41={id:41,gap:0,data:dive({id:41,zone:17,utc:[26,5,28,12,26,30],mode:1,max:3120,avg:1400,duration:2940,tMax:2000,tMin:1655,gf:[35,80],samples:long})};
/* dive 40: straddles the end of the ring; clock at UTC+5:45, which carries it past midnight */
const D40={id:40,gap:128,data:dive({id:40,zone:24,utc:[26,5,27,19,5,0],mode:2,max:1810,avg:900,duration:1200,tMax:2400,tMin:2210,gf:[0,0],samples:[
  {t:20,d:900,temp:2400,o2:21},{t:40,d:1810,temp:2210,o2:21},{t:60,d:400,temp:2300,o2:21}]})};
const D39={id:39,gap:0,data:dive({id:39,zone:15,utc:[26,5,20,8,0,0],mode:3,max:1250,avg:700,duration:75,tMax:2600,tMin:2500,gf:[0,0],samples:[
  {t:1,d:500,temp:2600,o2:21},{t:2,d:1250,temp:2500,o2:21}]})};
/* laid out so that dive 40 wraps round the end of the ring */
const AT=END-D39.data.length-200;

(async()=>{
  /* names */
  assert.strictEqual(drv.match({name:'Tablet'}),'Seac Tablet');
  assert.strictEqual(drv.match({name:'tablet0123'}),'Seac Tablet');
  assert.strictEqual(drv.match({name:'Tablet-1'}),null);
  assert.strictEqual(drv.match({name:'Tablet 1'}),null);
  assert.strictEqual(drv.match({name:'Screen'}),null);
  assert.strictEqual(DC.pick({name:'TABLET77'}).driver.id,'seac');

  let sim=computer([D39,D40,D41],{at:AT});
  assert.ok(sim.where[40]+D40.data.length>END&&sim.where[41]<sim.where[40],'the test dive wraps');
  let ctx=context();
  await drv.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,3);
  let d=ctx.dives[0];
  assert.strictEqual(d.fp,'29000000');
  assert.strictEqual(d.start,'2026-05-28T14:26');
  assert.strictEqual(d.duration,2940);
  assert.strictEqual(d.maxDepth,31.2);
  assert.strictEqual(d.avgDepth,14);
  assert.strictEqual(d.tMin,16.55);
  assert.strictEqual(d.mode,'oc-rec');
  assert.deepStrictEqual(d.gases,[{o2:32,he:0},{o2:50,he:0}]);
  assert.deepStrictEqual(d.gf,[35,80]);
  assert.deepStrictEqual(d.tanks,[{p0:200,p1:131}]);
  assert.strictEqual(d.serial,'424242');
  assert.strictEqual(d.fw,'105');
  assert.strictEqual(d.samples.length,70);
  assert.deepStrictEqual(d.samples[0],{t:10,d:1.5,temp:20,deco:false,gas:0,p:200});
  assert.strictEqual(d.samples[50].gas,1);
  assert.strictEqual(d.samples[51].gas,undefined);
  assert.strictEqual(d.samples[40].deco,true);
  assert.strictEqual(d.samples[43].deco,false);
  assert.strictEqual(d.decoSec,30);
  assert.strictEqual(d.samples[34].d,35.5);
  d=ctx.dives[1];
  assert.strictEqual(d.fp,'28000000');
  assert.strictEqual(d.start,'2026-05-28T00:50');
  assert.strictEqual(d.mode,'gauge');
  assert.strictEqual(d.maxDepth,18.1);
  assert.strictEqual(d.tMin,22.1);
  assert.strictEqual(d.tanks,undefined);
  assert.strictEqual(d.gf,undefined);
  assert.deepStrictEqual(d.samples.map(s=>s.d),[9,18.1,4],'the padding after the dive is not read as samples');
  assert.deepStrictEqual(d.samples.map(s=>s.t),[20,40,60]);
  d=ctx.dives[2];
  assert.strictEqual(d.start,'2026-05-20T08:00');
  assert.strictEqual(d.mode,'free');
  assert.strictEqual(d.samples.length,2);
  assert.ok(ctx.lines.includes('Downloading dive 3 of 3…'));
  assert.ok(sim.seen.every(s=>s.cmd!==0x1852||B.u32be(s.arg,4)<=2048));

  /* stopping at a dive already in the logbook, without asking for its address */
  sim=computer([D39,D40,D41],{at:AT});
  ctx=context(['28000000']);
  await drv.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,1);
  assert.strictEqual(sim.seen.filter(s=>s.cmd===0x1851).length,1);

  /* one garbled answer is asked for again */
  sim=computer([D39,D40,D41],{at:AT,corrupt:n=>n===6});
  ctx=context();
  await drv.download(sim.port,ctx);
  assert.strictEqual(ctx.dives.length,3);
  assert.strictEqual(ctx.dives[0].samples.length,70);
  assert.ok(ctx.logged.some(t=>/trying again/.test(t)));

  /* an answer that stays garbled is refused */
  sim=computer([D39,D40,D41],{at:AT,corrupt:(n,cmd)=>cmd===0x1852});
  ctx=context();
  await assert.rejects(drv.download(sim.port,ctx),/garbled/);
  assert.strictEqual(ctx.dives.length,0);

  /* a sample whose own checksum is wrong is refused, though the link was clean */
  sim=computer([D39,D40,D41],{at:AT,spoil:(mem,where)=>{mem[where[41]-BEGIN+128+64*3+9]^=1}});
  ctx=context();
  await assert.rejects(drv.download(sim.port,ctx),/damaged/);
  assert.strictEqual(ctx.dives.length,0);

  /* a newest dive with a damaged header is left out and the older ones still come */
  sim=computer([D39,D40,D41],{at:AT,spoil:(mem,where)=>{mem[where[41]-BEGIN+20]^=1}});
  ctx=context();
  await drv.download(sim.port,ctx);
  assert.deepStrictEqual(ctx.dives.map(x=>x.fp),['28000000','27000000']);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
