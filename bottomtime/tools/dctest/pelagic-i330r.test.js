/* Self-test for the Aqualung i330R / Apeks DSX reader: a simulated computer answers through a SlateDC.Port.
   Run: node pelagic-i330r.test.js */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const drv=require('../../dc/pelagic-i330r.js');
const B=DC.B,C=DC.C;
Object.assign(drv.tune,{timeout:200,retryMs:1});

const le16=(a,o,v)=>{a[o]=v&255;a[o+1]=v>>8&255};
const le32=(a,o,v)=>{a[o]=v&255;a[o+1]=v>>8&255;a[o+2]=v>>16&255;a[o+3]=v>>>24};
const near=(a,b,eps=0.011)=>assert(Math.abs(a-b)<=eps,a+' is not near '+b);
const feet=v=>v*0.3048,degC=f=>(f-32)*5/9,bar=psi=>psi*0.0689475729;

/* ---- dives built by hand, to the layout the reader expects */

/* i330R: a 64-byte logbook entry; then 80 bytes of settings, 16-byte samples, and a 48-byte summary */
function i330rDive(o,begin){
  const e=new Uint8Array(64).fill(0x11);
  e[0]=o.n;e[2]=o.mode;e[3]=o.when[3];e[4]=o.when[4];e[5]=o.when[2];e[6]=o.when[1];e[7]=o.when[0]-2000;
  const set=new Uint8Array(80);
  le32(set,12,o.fresh?0x10000:0);
  (o.o2||[]).forEach((v,i)=>{set[16+i]=v});
  set[36]=o.step;
  const rows=o.rows.map(r=>{
    if(o.mode===2){const s=new Uint8Array(4);le16(s,0,r.ft*10);return s}
    const s=new Uint8Array(16);
    if(r.surface){s[0]=0xBB;s[1]=r.surface[0];s[2]=r.surface[1];return s}
    if(r.marker){s[0]=0xAA;s[1]=1;return s}
    if(r.empty)return s.fill(r.empty===1?0:0xFF);
    le16(s,2,r.ft*10);le16(s,4,r.ndl||0);le16(s,6,r.decoMin||0);s[8]=r.stop||0;s[9]=r.ppo2||0;le16(s,10,r.f*10);
    return s;
  });
  const sum=new Uint8Array(48);
  le16(sum,10,o.maxFt*10);le16(sum,12,o.avgFt*10);
  const body=B.cat(set,...rows,sum);
  le32(e,8,begin);le32(e,12,begin+body.length);
  return{entry:e,body,begin,end:begin+body.length};
}

/* DSX: a 512-byte logbook entry; then 256 bytes of settings, 32-byte samples, and a 64-byte summary */
function dsxDive(o,begin,wrap){
  const e=new Uint8Array(512).fill(0x22);
  e[0]=o.n;e[45]=o.mode;e[3]=o.when[3];e[4]=o.when[4];e[5]=o.when[2];e[6]=o.when[1];e[7]=o.when[0]-2000;
  const set=new Uint8Array(256);
  set[36]=o.step;set[0x70]=o.gf[0];set[0x71]=o.gf[1];
  for(let i=0;i<6;i++){
    set[0x89+o.mode*16+i]=o.gases[i]?o.gases[i][0]:0;
    e[0xB9+o.mode*16+i]=o.gases[i]?o.gases[i][1]:0;
  }
  le16(set,250,o.psi0);
  const rows=o.rows.map(r=>{
    const s=new Uint8Array(32);
    s[0]=r.gas<<4;le16(s,2,r.ft*10);le16(s,4,r.ndl||0);le16(s,6,r.decoMin||0);s[8]=r.stop||0;
    le16(s,10,r.f*10);le16(s,12,r.ppo2||100);le16(s,14,r.psi);s[16]=5;s[19]=r.tts||0;
    return s;
  });
  const sum=new Uint8Array(64);
  le16(sum,8,o.seconds);le16(sum,10,o.maxFt*10);le16(sum,12,o.avgFt*10);le16(sum,16,o.minF*10);le16(sum,18,o.maxF*10);
  const body=B.cat(set,...rows,sum);
  const L=drv.LAYOUT_DSX;
  let end=begin+body.length;
  if(end>L.profEnd)end=L.profBegin+(end-L.profEnd);
  le32(e,8,begin);le32(e,12,end);
  return{entry:e,body,begin,end};
}

const I1={n:1,mode:0,when:[2026,5,27,9,5],fresh:true,o2:[32,0,20],step:30,maxFt:60,avgFt:41,
  rows:[{ft:20,ndl:99,f:75},{ft:60,ndl:40,f:70.2},{empty:1},{ft:30,ndl:80,f:72},{ft:10,ndl:99,f:74}]};
const I2={n:2,mode:0,when:[2026,5,28,14,26],fresh:false,o2:[21,50,0],step:15,maxFt:131.5,avgFt:70,
  rows:[{ft:50,ndl:60,f:68},{ft:131.5,ndl:2,f:55.4},{marker:1},{ft:100,decoMin:7,stop:20,f:56},{ft:20,decoMin:3,stop:10,f:60},
        {surface:[0x01,0x10]},{ft:15,ndl:99,f:62},{empty:2}]};
const I3={n:3,mode:2,when:[2026,5,29,8,0],step:0,maxFt:33,avgFt:15,rows:[{ft:10},{ft:33},{ft:12}]};

const D1={n:1,mode:1,when:[2026,6,1,10,0],step:10,gf:[40,85],gases:[[21,0],[50,0],[100,0]],psi0:3000,seconds:1800,maxFt:98,avgFt:60,minF:61,maxF:72,
  rows:[{gas:1,ft:30,ndl:99,f:72,psi:3000},{gas:1,ft:98,ndl:15,f:61,psi:2500},{gas:1,ft:40,ndl:60,f:66,psi:1200}]};
const D2={n:2,mode:1,when:[2026,6,2,11,30],step:20,gf:[30,70],gases:[[18,45],[50,0],[100,0],[0,0],[0,0],[0,0]],psi0:3400,seconds:4000,maxFt:197,avgFt:110,minF:48.2,maxF:70,
  rows:[{gas:1,ft:60,ndl:99,f:70,psi:3400},{gas:1,ft:197,decoMin:20,stop:70,f:48.2,psi:2600},{gas:2,ft:70,decoMin:5,stop:20,f:52,psi:2900,tts:9},
        {gas:1,ft:65,decoMin:4,stop:20,f:52,psi:2550},{gas:3,ft:20,decoMin:3,stop:20,f:58,psi:2000}]};
const D3={n:3,mode:0,when:[2026,6,3,12,0],step:10,gf:[50,80],gases:[[21,35]],psi0:10000,seconds:600,maxFt:66,avgFt:40,minF:59,maxF:60,
  rows:[{gas:1,ft:66,ndl:30,f:59,psi:10000}]};

/* ---- the simulated computer: flash memory behind the packet protocol */
function computer(opt){
  const dsx=opt.model===drv.DSX,L=dsx?drv.LAYOUT_DSX:drv.LAYOUT_I330R;
  const mem=new Uint8Array(dsx?0x02000000:0x00400000).fill(0xFF);
  const put=(addr,bytes,lo,hi)=>{for(let i=0;i<bytes.length;i++){let a=addr+i;if(a>=hi)a=lo+(a-hi);mem[a]=bytes[i]}};
  const dives=opt.dives;             /* oldest first */
  dives.forEach(d=>put(d.begin,d.body,L.profBegin,L.profEnd));
  const map=new Uint8Array(256);
  le32(map,0x50,L.logBegin);le32(map,0x54,L.logEnd-1);le32(map,0x70,L.profBegin);le32(map,0x74,L.profEnd-1);
  if(dsx){
    /* a ring, oldest entry first */
    const first=opt.logAt||L.logBegin;
    dives.forEach((d,i)=>put(first+i*512,d.entry,L.logBegin,L.logEnd));
    let last=first+dives.length*512;if(last>L.logEnd)last=L.logBegin+(last-L.logEnd);
    le32(map,0x58,first);le32(map,0x5C,last);
  }else{
    /* newest entry at the very start, older ones after it */
    dives.slice().reverse().forEach((d,i)=>put(L.logBegin+i*64,d.entry,L.logBegin,L.logEnd));
    le32(map,0x58,L.logBegin);le32(map,0x5C,L.logBegin+dives.length*64-1);
  }
  if(dives.length){le32(map,0x78,dives[0].begin);le32(map,0x7C,dives[dives.length-1].end)}
  const seal=t=>{const c=C.crc16ccitt(t.subarray(0,254),0xFFFF,0);t[254]=c>>8;t[255]=c&255;return t};
  seal(map);if(opt.badMapCrc)map[255]^=1;
  const cal=new Uint8Array(256);cal[12]=0x56;cal[13]=0x34;cal[14]=0x12;seal(cal);
  const id=new Uint8Array(16);id[12]=opt.model>>8;id[13]=opt.model&255;
  const code=Uint8Array.from({length:16},(_,i)=>0xA0+i);
  let unlocked=false,awake=false,authed=false,spoil=opt.spoilReads||0;
  const port=new DC.Port(async pkt=>{
    port.sent++;
    assert(pkt.length>=5&&pkt[0]===drv.START,'start byte');
    assert.strictEqual(pkt.length,pkt[4]+5);
    const copy=pkt.slice();copy[3]=0;assert.strictEqual(drv.sum(copy),pkt[3],'checksum of the command');
    const flag=pkt[1],cmd=pkt[2],arg=pkt.subarray(5);
    const out=(f,payload,bad)=>{const p=drv.frame(cmd,f,payload);if(bad)p[p.length-1]^=0x04;port.feed(p)};
    const finish=codeByte=>out(drv.F_LAST,[codeByte,0]);
    const data=(bytes,bad)=>{for(let o=0;o<bytes.length;o+=180)out(drv.F_DATA,bytes.subarray(o,o+180),bad&&o===180)};
    if(cmd===drv.CMD.accessRequest){
      if(flag===drv.F_REQUEST){assert(B.eq(arg,new Uint8Array(9)));return finish(drv.READY)}
      assert.strictEqual(flag,drv.F_DATA);assert.strictEqual(arg.length,16);
      unlocked=B.eq(arg,code);return finish(unlocked?drv.DONE:drv.BAD_CODE);
    }
    if(cmd===drv.CMD.accessCode){
      if(flag===drv.F_REQUEST)return finish(drv.READY);
      assert.strictEqual(flag,drv.F_DATA);port.pins.push(Array.from(arg).join(''));
      if(!B.eq(arg,[0,1,2,3,4,5]))return finish(drv.BAD_CODE);
      data(code);return finish(drv.DONE);
    }
    assert(unlocked,'asked for something before being let in');
    if(cmd===drv.CMD.wake){assert.strictEqual(flag,drv.F_REQUEST);assert(B.eq(arg,[0,0,0,0,0x0C,0,0,0,0]));awake=true;data(id);return finish(drv.DONE)}
    assert(awake);
    if(cmd===drv.CMD.auth){
      assert(B.eq(arg,dsx?[0xFF,0xFF,0xFF,0xFF,0,0,0,0,0]:[0x37,0x30,0x31,0x55,0,0,0,0,0]));authed=true;return finish(drv.READY);
    }
    assert(authed);
    if(cmd===drv.CMD.hwCal){assert(B.eq(arg,[0,0,0,0,0,1,0,0,0]));data(cal);return finish(drv.DONE)}
    if(cmd===drv.CMD.flashMap){data(map);return finish(drv.DONE)}
    if(cmd===drv.CMD.readFlash){
      assert.strictEqual(flag,drv.F_NONE);assert.strictEqual(arg.length,9);
      const a=B.u32le(arg,0),n=B.u32le(arg,4);
      assert(a%16===0&&n===4096&&a+n<=mem.length,'a flash read of an odd shape');
      port.reads.push(a);
      const bad=spoil>0;if(bad)spoil--;
      data(mem.subarray(a,a+n),bad);return finish(drv.DONE);
    }
    assert.fail('unknown command 0x'+cmd.toString(16));
  },{name:opt.name});
  port.sent=0;port.pins=[];port.reads=[];port.code=code;
  return port;
}

function context(opt={}){
  const store=opt.store||{},c={model:opt.model,dives:[],lines:[],asked:0,store,
    known:fp=>!!(opt.known&&opt.known.includes(fp)),
    dive:d=>c.dives.push(d),progress:t=>c.lines.push(t),log:t=>c.lines.push(t),
    cancelled:()=>!!(opt.cancelAfter!=null&&c.dives.length>=opt.cancelAfter),
    ask:async()=>{c.asked++;return opt.pins?opt.pins.shift():null},
    get:k=>store[k]||null,set:(k,v)=>{store[k]=v}};
  return c;
}
const driver=DC.drivers.find(d=>d.id==='pelagic-i330r');

(async()=>{
  /* recognising the computer by name */
  assert.strictEqual(drv.match({name:'GD123456'}),'i330R');
  assert.strictEqual(drv.match({name:'GM000042'}),'i330R Console');
  assert.strictEqual(drv.match({name:'GA5'}),'Apeks DSX');
  assert.strictEqual(drv.match({name:'gd77'}),'i330R');
  assert.strictEqual(DC.pick({name:'GD123456',services:[]}).driver.id,'pelagic-i330r');
  for(const n of['','G','GD12x','GD 12','FQ123456','ER000001','GK123','Aqualung i330R','GD123456 '])assert.strictEqual(drv.match({name:n}),null,n);
  assert.strictEqual(drv.pinBytes('12345').join(''),'012345');
  assert.strictEqual(drv.pinBytes('12a'),null);assert.strictEqual(drv.pinBytes('1234567'),null);

  /* ---- i330R: three dives, first connection, so the PIN is asked for (once wrongly shaped) and the code kept */
  const L=drv.LAYOUT_I330R;
  const a=i330rDive(I1,L.profBegin+0x40),b=i330rDive(I2,a.end+16),f=i330rDive(I3,b.end);   /* 16 unused bytes between the first two */
  let port=computer({model:drv.I330R,name:'GD123456',dives:[a,b,f]});
  let ctx=context({model:'i330R',pins:['12 34','012345']});
  await driver.download(port,ctx);
  assert.strictEqual(ctx.asked,2);assert.deepStrictEqual(port.pins,['012345']);
  assert.strictEqual(ctx.store.accesscode,B.hex(port.code));
  assert.strictEqual(ctx.dives.length,3);
  assert(ctx.lines.includes('Downloading dive 2 of 3…'));
  const [free,d2,d1]=ctx.dives;                         /* newest first */

  assert.strictEqual(d2.fp,B.hex(b.entry));assert.strictEqual(d2.fp.length,128);
  assert.strictEqual(d2.start,'2026-05-28T14:26');
  assert.strictEqual(d2.mode,'oc-rec');assert.strictEqual(d2.water,'salt');assert.strictEqual(d2.serial,'123456');
  assert.deepStrictEqual(d2.gases,[{o2:21,he:0},{o2:50,he:0},{o2:21,he:0}]);
  near(d2.maxDepth,feet(131.5));near(d2.avgDepth,feet(70));near(d2.tMin,degC(55.4),0.06);
  /* four samples, 70 s at the surface (four more), one last sample: nine steps of 15 s */
  assert.strictEqual(d2.samples.length,9);assert.strictEqual(d2.duration,135);
  assert.deepStrictEqual(d2.samples.map(s=>s.t),[15,30,45,60,75,90,105,120,135]);
  near(d2.samples[1].d,feet(131.5));near(d2.samples[1].temp,degC(55.4),0.06);
  assert.deepStrictEqual(d2.samples.map(s=>!!s.deco),[false,false,true,true,false,false,false,false,false]);
  assert.strictEqual(d2.decoSec,30);
  assert.strictEqual(d2.samples[4].d,0);near(d2.samples[8].d,feet(15));
  assert(d2.samples.every(s=>s.p===undefined&&s.gas===undefined));assert.strictEqual(d2.tanks,undefined);

  assert.strictEqual(d1.fp,B.hex(a.entry));assert.strictEqual(d1.start,'2026-05-27T09:05');
  assert.strictEqual(d1.water,'fresh');assert.deepStrictEqual(d1.gases,[{o2:32,he:0},{o2:21,he:0},{o2:21,he:0}]);
  assert.strictEqual(d1.samples.length,4);assert.strictEqual(d1.duration,120);assert.strictEqual(d1.decoSec,0);
  near(d1.maxDepth,feet(60));near(d1.samples[1].d,feet(60));near(d1.tMin,degC(70.2),0.06);near(d1.samples[0].temp,degC(75),0.06);

  assert.strictEqual(free.mode,'free');assert.strictEqual(free.start,'2026-05-29T08:00');assert.strictEqual(free.gases,undefined);
  assert.deepStrictEqual(free.samples.map(s=>s.t),[1,2,3]);near(free.samples[1].d,feet(33));near(free.maxDepth,feet(33));
  assert.strictEqual(free.duration,3);

  /* second connection: the kept code works, nobody is asked; the newest two are new, the next one is known */
  port=computer({model:drv.I330R,name:'GD123456',dives:[a,b,f]});
  ctx=context({store:ctx.store,known:[B.hex(a.entry)]});
  await driver.download(port,ctx);
  assert.strictEqual(ctx.asked,0);
  assert.deepStrictEqual(ctx.dives.map(d=>d.start),['2026-05-29T08:00','2026-05-28T14:26']);
  /* the newest dive known: nothing comes over, and no profile memory is read at all */
  port=computer({model:drv.I330R,name:'GD123456',dives:[a,b,f]});
  ctx=context({store:ctx.store,known:[B.hex(f.entry)]});
  await driver.download(port,ctx);
  assert.strictEqual(ctx.dives.length,0);assert(port.reads.every(x=>x<L.logEnd));

  /* a wrong PIN, and giving up at the prompt */
  port=computer({model:drv.I330R,name:'GD123456',dives:[a]});
  await assert.rejects(driver.download(port,context({pins:['999999']})),/PIN/);
  port=computer({model:drv.I330R,name:'GD123456',dives:[a]});
  await assert.rejects(driver.download(port,context({})),/cancelled/);
  /* a stale code is replaced after asking again */
  port=computer({model:drv.I330R_C,name:'GM1',dives:[a]});
  ctx=context({store:{accesscode:'00112233445566778899aabbccddeeff'},pins:['12345']});
  await driver.download(port,ctx);
  assert.strictEqual(ctx.asked,1);assert.strictEqual(ctx.store.accesscode,B.hex(port.code));assert.strictEqual(ctx.dives.length,1);

  /* stopping when the dialog is closed */
  port=computer({model:drv.I330R,name:'GD1',dives:[a,b,f]});
  ctx=context({store:{accesscode:B.hex(port.code)},cancelAfter:1});
  await driver.download(port,ctx);assert.strictEqual(ctx.dives.length,1);

  /* ---- a garbled packet: one bad flash answer is asked for again; bad every time, the download fails */
  port=computer({model:drv.I330R,name:'GD1',dives:[a,b],spoilReads:2});
  ctx=context({store:{accesscode:B.hex(port.code)}});
  await driver.download(port,ctx);
  assert.strictEqual(ctx.dives.length,2);assert.strictEqual(ctx.dives[0].fp,B.hex(b.entry));
  assert(ctx.lines.some(t=>/trying again/.test(t)));
  port=computer({model:drv.I330R,name:'GD1',dives:[a,b],spoilReads:1000});
  ctx=context({store:{accesscode:B.hex(port.code)}});
  await assert.rejects(driver.download(port,ctx),/unexpected/);assert.strictEqual(ctx.dives.length,0);
  assert.strictEqual(port.reads.length,4);
  /* the memory map carries its own CRC */
  port=computer({model:drv.I330R,name:'GD1',dives:[a,b],badMapCrc:true});
  ctx=context({store:{accesscode:B.hex(port.code)}});
  await assert.rejects(driver.download(port,ctx),/unexpected/);
  assert.throws(()=>drv.unframe(Uint8Array.from([0xCD,0xC0,0x0D,0x00,2,2,0]),0x0D),/unexpected/);

  /* ---- DSX: 512-byte entries in a ring that wraps, the newest profile wrapping round the end of the profile memory */
  const X=drv.LAYOUT_DSX;
  const p1=dsxDive(D1,X.profEnd-0x280),p2=dsxDive(D2,p1.end),p3=dsxDive(D3,p2.end);
  assert(p2.end<p2.begin,'the second profile should wrap');
  port=computer({model:drv.DSX,name:'GA000777',dives:[p1,p2,p3],logAt:X.logEnd-1024});
  ctx=context({store:{accesscode:B.hex(port.code)}});
  await driver.download(port,ctx);
  assert.strictEqual(ctx.dives.length,3);
  const [x3,x2,x1]=ctx.dives;
  assert.strictEqual(x2.fp,B.hex(p2.entry));assert.strictEqual(x2.fp.length,1024);
  assert.strictEqual(x2.start,'2026-06-02T11:30');assert.strictEqual(x2.mode,'oc-tec');
  assert.deepStrictEqual(x2.gf,[30,70]);assert.strictEqual(x2.duration,4000);assert.strictEqual(x2.serial,'123456');
  assert.deepStrictEqual(x2.gases,[{o2:18,he:45},{o2:50,he:0},{o2:100,he:0},{o2:21,he:0},{o2:21,he:0},{o2:21,he:0}]);
  near(x2.maxDepth,feet(197));near(x2.avgDepth,feet(110));near(x2.tMin,degC(48.2),0.06);
  assert.deepStrictEqual(x2.samples.map(s=>s.t),[20,40,60,80,100]);
  assert.deepStrictEqual(x2.samples.map(s=>s.gas),[0,undefined,1,0,2]);
  near(x2.samples[1].d,feet(197));near(x2.samples[1].temp,degC(48.2),0.06);
  /* three tanks in the order they were first breathed from; the samples carry the first one's pressure */
  assert.strictEqual(x2.tanks.length,3);
  near(x2.tanks[0].p0,bar(3400),0.06);near(x2.tanks[0].p1,bar(2550),0.06);near(x2.tanks[1].p0,bar(2900),0.06);near(x2.tanks[2].p1,bar(2000),0.06);
  near(x2.samples[1].p,bar(2600),0.06);assert.strictEqual(x2.samples[2].p,undefined);near(x2.samples[3].p,bar(2550),0.06);
  assert.strictEqual(x2.decoSec,80);assert.strictEqual(x2.samples[0].deco,false);

  assert.strictEqual(x1.start,'2026-06-01T10:00');assert.deepStrictEqual(x1.gf,[40,85]);assert.strictEqual(x1.duration,1800);
  assert.deepStrictEqual(x1.gases.slice(0,3),[{o2:21,he:0},{o2:50,he:0},{o2:100,he:0}]);
  near(x1.tanks[0].p0,bar(3000),0.06);near(x1.tanks[0].p1,bar(1200),0.06);near(x1.maxDepth,feet(98));near(x1.tMin,degC(61),0.06);
  assert.strictEqual(x1.samples[0].gas,0);assert.strictEqual(x1.samples[1].gas,undefined);

  /* closed circuit, and no transmitter: no tank and no pressures */
  assert.strictEqual(x3.mode,'ccr');assert.deepStrictEqual(x3.gases[0],{o2:21,he:35});
  assert.strictEqual(x3.tanks,undefined);assert.strictEqual(x3.samples[0].p,undefined);

  port=computer({model:drv.DSX,name:'GA000777',dives:[p1,p2,p3],logAt:X.logEnd-1024});
  ctx=context({store:{accesscode:B.hex(port.code)},known:[B.hex(p2.entry)]});
  await driver.download(port,ctx);
  assert.deepStrictEqual(ctx.dives.map(d=>d.start),['2026-06-03T12:00']);

  /* an empty logbook is not an error */
  port=computer({model:drv.DSX,name:'GA1',dives:[]});
  ctx=context({store:{accesscode:B.hex(port.code)}});
  await driver.download(port,ctx);assert.strictEqual(ctx.dives.length,0);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
