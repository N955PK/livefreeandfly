/* Self-test for the Pelagic reader: a simulated dive computer answers the driver over a SlateDC.Port, from a memory image
   built here by hand to the format the driver decodes. Run with `node pelagic.test.js`; prints `ok`. */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const P=require('../../dc/pelagic.js');
const B=DC.B,C=DC.C;
P.tune.timeout=150;P.tune.pause=5;

const bcd=n=>(Math.floor(n/10)<<4)|n%10;
const near=(a,b,eps=0.011)=>assert(Math.abs(a-b)<=eps,a+' is not close to '+b);

/* ---- the computer's side of the protocol */
class Sim{
  constructor(model,name,version){
    this.m=model;this.L=model.layout;this.name=name;
    this.mem=new Uint8Array(this.L.mem).fill(0xFF);
    this.version=B.bytes(version);assert.strictEqual(this.version.length,16);
    this.unlocked=false;this.handshakes=0;this.reads=0;this.quit=false;this.pad=0;
    this.corrupt=0;       /* how many page answers to send with a wrong checksum */
    this.parts=[];this.sent=[];
    this.port=new DC.Port(async b=>this.rx(b),{name});
  }
  rx(p){
    assert(p.length<=20,'packet too long');
    assert.strictEqual(p[0],0xCD);assert.strictEqual(p[1]&0xC0,0x40);assert.strictEqual(p[1]&0x1F,this.parts.length);
    assert.strictEqual(p[3],p.length-4);
    this.parts.push(p.subarray(4));
    if(p[1]&0x20)return;
    const cmd=B.cat(...this.parts);this.parts=[];
    this.sent.push(cmd[0]);
    const r=this.answer(cmd);
    if(!r)return;
    for(let o=0,k=0;o<r.length;o+=16,k++){
      const n=Math.min(16,r.length-o);
      this.port.feed(B.cat([0xCD,0xC0|(o+n<r.length?0x20:0)|(k&0x1F),p[2],n],r.subarray(o,o+n)));
    }
  }
  page(addr,size,crc){
    this.reads++;
    const d=this.mem.slice(addr,addr+size);
    let sum=crc===2?C.add16(d):C.add8(d);
    if(this.corrupt>0){this.corrupt--;sum^=1}
    return B.cat([P.ACK],d,crc===2?[sum&255,sum>>8]:[sum]);
  }
  answer(c){
    const n=c[1]<<8|c[2],L=this.L;
    switch(c[0]){
      case 0x84:{const d=B.cat(this.version,new Uint8Array(this.pad));return B.cat([P.ACK],d,[C.add8(d)])}
      case 0xE5:{
        const key=Array.from(this.name.slice(2,8),ch=>ch.charCodeAt(0)-48).concat([0,0]);
        if(c.length!==10||!B.eq(c.subarray(1,9),Uint8Array.from(key))||c[9]!==C.add8(key))return Uint8Array.of(P.NAK);
        this.unlocked=true;this.handshakes++;return Uint8Array.of(P.ACK)}
      case 0xB1:if(!this.unlocked||L.big!==1)return Uint8Array.of(P.NAK);return this.page(n*16,16,1);
      case 0xB4:if(!this.unlocked||L.big!==8)return Uint8Array.of(P.NAK);return this.page(n*16,128,this.m.crc2?2:1);
      case 0xB8:if(!this.unlocked||L.big!==16)return Uint8Array.of(P.NAK);return this.page(n*16,256,2);
      case 0xF6:if(!this.unlocked||!L.high)return Uint8Array.of(P.NAK);return this.page(L.high+n*256,256,2);
      case 0x6A:assert(B.eq(c,Uint8Array.of(0x6A,0x05,0xA5,0x00)));this.quit=true;return Uint8Array.of(P.NAK);
    }
    return Uint8Array.of(P.NAK);
  }
  /* page 0: model number and serial; page 4: the ring pointers */
  identity(serial,lbFirst,lbLast){
    const id=new Uint8Array(16);id[8]=this.m.id>>8;id[9]=this.m.id&255;
    id[10]=bcd(Math.floor(serial/10000));id[11]=bcd(Math.floor(serial/100)%100);id[12]=bcd(serial%100);
    this.mem.set(id,0);
    const pt=new Uint8Array(16);pt[4]=lbFirst&255;pt[5]=lbFirst>>8;pt[6]=lbLast&255;pt[7]=lbLast>>8;
    this.mem.set(pt,0x40);
  }
  /* writes bytes into the profile ring starting at addr, wrapping at its end; returns the address after them */
  profile(addr,bytes){
    const[b,e]=this.L.pf;
    for(const x of bytes){this.mem[addr++]=x;if(addr===e)addr=b}
    return addr;
  }
}

async function run(sim,opt={}){
  const dives=[],log=[],progress=[];
  const ctx={model:sim.m.name,known:fp=>(opt.known||[]).includes(fp),dive:d=>{dives.push(d);if(opt.onDive)opt.onDive(d)},
    progress:t=>progress.push(t),log:t=>log.push(t),cancelled:()=>!!(opt.cancel&&opt.cancel())};
  const drv=DC.drivers.find(d=>d.id==='pelagic');
  await drv.download(sim.port,ctx);
  return{dives,log,progress};
}
const fails=async(p,re)=>{let err=null;try{await p}catch(e){err=e}assert(err,'expected a failure');assert(re.test(err.message),err.message);return err};

/* ---- 1. Aqualung i300C: 8-byte entries with packed 12-bit pointers, 8-byte samples, single-page reads */
function i300c(){
  const m=P.byId(0x4648),sim=new Sim(m,'FH012345','AQUA300C 2B 512K');
  const sample=(ft16,degF,deco)=>{const s=new Uint8Array(8);s[0]=1;s[3]=degF;s[4]=ft16&255;s[5]=ft16>>8&15;s[7]=deco?0x10:0;return s};
  const dive=(o2,ivl,t0,samples,maxFt16)=>{
    const h=new Uint8Array(48);h[0x17-8]=ivl;h[44]=o2[0];h[45]=o2[1];h[46]=o2[2];h[47]=t0;
    const f=new Uint8Array(16);f[4]=maxFt16&255;f[5]=maxFt16>>8;
    const body=B.cat(h,...samples);
    return B.cat(body,new Uint8Array((16-body.length%16)%16),f);
  };
  const entry=(y,mo,d,h12,pm,mi,first,last)=>{
    const yy=y-2000,fp=first/16,lp=last/16-1;
    return Uint8Array.of(bcd(mi),bcd(h12)|(pm?0x80:0),0x11,d|((yy&0x70)<<1),mo<<4|(yy&15),fp&255,(fp>>8&15)|(lp&15)<<4,lp>>4&255);
  };
  /* older dive: wraps round the end of the profile ring */
  const p1=dive([32,0,0],0,70,[sample(320,70),sample(1600,68),sample(1608,50,true),sample(160,60)],1608);
  const a1=0xFE00-32,e1=sim.profile(a1,p1);
  /* newer dive: follows it, 30-second samples, oxygen stored as 20 meaning air */
  const p2=dive([20,50,0],2,75,[sample(480,75),sample(960,72),sample(240,73)],960);
  const e2=sim.profile(e1,p2);
  const en1=entry(2024,3,9,11,false,5,a1,e1),en2=entry(2024,3,9,2,true,45,e1,e2);
  /* the logbook ring wraps as well: the older entry is its last slot, the newer its first */
  sim.mem.set(en1,0x0A38);sim.mem.set(en2,0x0240);
  sim.identity(12345,0x0A38,0x0240);
  return{sim,en1,en2};
}

async function testI300C(){
  let{sim,en1,en2}=i300c();
  const r=await run(sim);
  assert.strictEqual(r.dives.length,2);
  const[d2,d1]=r.dives;                       /* newest first */
  assert.strictEqual(d2.fp,B.hex(en2));assert.strictEqual(d1.fp,B.hex(en1));
  assert.strictEqual(d2.start,'2024-03-09T14:45');assert.strictEqual(d1.start,'2024-03-09T11:05');
  assert.strictEqual(d1.duration,8);assert.strictEqual(d2.duration,90);
  near(d1.maxDepth,1608/16*0.3048);near(d2.maxDepth,18.29);
  near(d1.tMin,10);near(d2.tMin,(72-32)*5/9,0.06);
  assert.deepStrictEqual(d1.gases,[{o2:32,he:0},{o2:21,he:0},{o2:21,he:0}]);
  assert.deepStrictEqual(d2.gases,[{o2:21,he:0},{o2:50,he:0},{o2:21,he:0}]);
  assert.strictEqual(d1.mode,'oc-rec');assert.strictEqual(d1.tanks,undefined);assert.strictEqual(d1.water,undefined);
  assert.strictEqual(d1.serial,'12345');assert.strictEqual(d1.fw,'2B');
  assert.deepStrictEqual(d1.samples.map(s=>s.t),[2,4,6,8]);
  near(d1.samples[1].d,30.48);near(d1.samples[1].temp,20);assert.strictEqual(d1.samples[1].p,undefined);
  assert.deepStrictEqual(d1.samples.map(s=>s.deco),[false,false,true,false]);assert.strictEqual(d1.decoSec,2);
  assert.deepStrictEqual(d2.samples.map(s=>s.t),[30,60,90]);
  assert(sim.quit,'the computer was told goodbye');assert.strictEqual(sim.handshakes,1);
  assert(r.progress.includes('Downloading dive 2 of 2…'));

  const full=sim.reads;
  /* stopping at a dive Slate already has: only the newer one comes, and the older profile is never fetched */
  ({sim,en1,en2}=i300c());
  const k=await run(sim,{known:[B.hex(en1)]});
  assert.deepStrictEqual(k.dives.map(d=>d.fp),[B.hex(en2)]);
  assert.strictEqual(sim.reads,full-6,'the six pages of the older profile were not fetched');
  ({sim,en2}=i300c());
  const none=await run(sim,{known:[B.hex(en2)]});
  assert.strictEqual(none.dives.length,0);assert.strictEqual(sim.reads,3);

  /* one bad checksum is retried; a computer that keeps sending them is given up on */
  ({sim}=i300c());sim.corrupt=1;
  const again=await run(sim);
  assert.strictEqual(again.dives.length,2);assert(again.log.some(t=>/checksum/.test(t)));
  ({sim}=i300c());sim.corrupt=1e9;
  await fails(run(sim),/sent something unexpected/);

  /* cancelling after the first dive */
  ({sim}=i300c());
  let n=0;
  const c=await run(sim,{onDive:()=>n++,cancel:()=>n>0});
  assert.strictEqual(c.dives.length,1);assert(sim.quit);

  /* a name that does not unlock this computer */
  ({sim}=i300c());sim.port.name='FH999999';
  await fails(run(sim),/refused/);
}

/* ---- 2. Aqualung i770R: 16-byte entries, 256-byte blocks in high memory, tank pressure, four gases */
function i770r(){
  const m=P.byId(0x4651),sim=new Sim(m,'FQ001124','AQUA770R 1A \0\0\0\0');
  sim.pad=4;                                   /* this model pads its version answer */
  const sample=(ft16,psi,degF,stop)=>{const s=new Uint8Array(16);s[0]=1;s[2]=ft16&255;s[3]=ft16>>8;s[4]=psi&255;s[5]=psi>>8;s[11]=degF;s[15]=(stop||0)<<4;return s};
  const tankSwitch=(tank,psi)=>{const s=new Uint8Array(16);s[0]=0xAA;s[1]=tank;s[4]=psi/2>>8;s[5]=psi/2&255;return s};
  const surface=(min,sec)=>{const s=new Uint8Array(16);s[0]=0xBB;s[1]=bcd(min);s[2]=bcd(sec);return s};
  const dive=(fresh,ivl,o2,psi0,samples,minutes,maxFt16,minF)=>{
    const h=new Uint8Array(64);h[0x18-16]=fresh?0x80:0;h[0x1F-16]=ivl;o2.forEach((x,i)=>h[0x30-16+i*2]=x);
    h[58]=psi0&255;h[59]=psi0>>8;h[63]=70;
    const f=new Uint8Array(16);f[0]=minutes&255;f[1]=minutes>>8|0x80;f[4]=maxFt16&255;f[5]=maxFt16>>8;f[6]=minF;
    return B.cat(h,...samples,f);
  };
  const entry=(y,mo,d,h12,pm,mi,first,blocks,used)=>{
    const e=new Uint8Array(16),f=(first-0x40000)/256,l=f+blocks-1,n=used/16-1;
    e[0]=bcd(mi);e[1]=bcd(h12)|(pm?0x80:0);e[4]=f&255;e[5]=f>>8;e[6]=l&255;e[7]=l>>8;e[8]=mo;e[9]=d;e[10]=y-2000;e[12]=n&255;e[13]=n>>8;
    return e;
  };
  const p1=dive(false,0,[32,0,50,100],3000,[sample(800,3000,72),sample(1920,2900,64,2),sample(1920,2800,61,2),
    tankSwitch(2,1000),sample(320,900,63),tankSwitch(1,2700),sample(80,2650,66)],41,1920,61);
  const samples2=[];for(let i=0;i<20;i++)samples2.push(sample(160+i*16,2500-i*10,80));
  samples2.splice(10,0,surface(1,10));
  const p2=dive(true,1,[21,0,0,0],2500,samples2,5,464,80);
  const a1=0x40000+0x100*7,a2=a1+0x100,blocks2=Math.ceil(p2.length/256);
  sim.profile(a1,p1);sim.profile(a2,p2);
  const en1=entry(2025,11,30,12,false,0,a1,1,p1.length),en2=entry(2025,12,1,12,true,30,a2,blocks2,p2.length);
  sim.mem.set(en1,0x2000);sim.mem.set(en2,0x2010);
  sim.identity(1124,0x2000,0x2010);
  return{sim,en1,en2};
}

async function testI770R(){
  const{sim,en1,en2}=i770r();
  const r=await run(sim);
  assert.strictEqual(r.dives.length,2);
  const[d2,d1]=r.dives;
  assert.strictEqual(d1.fp,B.hex(en1));assert.strictEqual(d2.fp,B.hex(en2));assert.strictEqual(d1.fp.length,32);
  assert.strictEqual(d1.start,'2025-11-30T00:00');assert.strictEqual(d2.start,'2025-12-01T12:30');
  assert.strictEqual(d1.duration,41*60);assert.strictEqual(d2.duration,300);
  near(d1.maxDepth,36.58);near(d1.tMin,(61-32)*5/9,0.06);
  assert.strictEqual(d1.water,'salt');assert.strictEqual(d2.water,'fresh');
  assert.deepStrictEqual(d1.gases,[{o2:32,he:0},{o2:21,he:0},{o2:50,he:0},{o2:100,he:0}]);
  assert.strictEqual(d1.serial,'1124');assert.strictEqual(d1.fw,'1A');
  assert.deepStrictEqual(d1.samples.map(s=>s.t),[2,4,6,8,10]);
  near(d1.samples[0].p,206.84);near(d1.samples[1].p,199.95);near(d1.samples[1].d,36.58);near(d1.samples[1].temp,17.8,0.06);
  assert.strictEqual(d1.samples[3].p,undefined,'the second tank is not reported as the first');
  near(d1.samples[4].p,2650*0.0689475729);
  assert.strictEqual(d1.tanks.length,2);near(d1.tanks[0].p0,206.84);near(d1.tanks[0].p1,182.71);near(d1.tanks[1].p0,62.05);
  assert.deepStrictEqual(d1.samples.map(s=>s.deco),[false,true,true,false,false]);assert.strictEqual(d1.decoSec,4);
  /* second dive: 15-second samples with 70 seconds at the surface in the middle, worth four samples at depth 0 */
  assert.strictEqual(d2.samples.length,24);
  assert.deepStrictEqual(d2.samples.slice(9,15).map(s=>[s.t,s.d>0]),[[150,true],[165,false],[180,false],[195,false],[210,false],[225,true]]);
  assert(sim.sent.includes(0xF6)&&sim.sent.includes(0xB8),'both read commands used');
  assert(sim.quit);
}

/* ---- 3. Oceanic Pro Plus 4: 128-byte reads with a two-byte checksum, unlocked again every 50 requests */
async function testProPlus4(){
  const m=P.byId(0x4656),sim=new Sim(m,'FV000042','PROPLUS4 3C 512K');
  const sample=(ft16,psi,step,up,stop)=>{const s=new Uint8Array(8);s[0]=psi/5>>8;s[1]=psi/5&255;s[2]=ft16&255;s[3]=ft16>>8;s[5]=(stop||0)<<4|(up?4:0);s[7]=step<<2;return s};
  const samples=[sample(480,3000,0,true),sample(1280,2950,2,false),sample(1280,2900,1,false,1),sample(320,2850,3,true)];
  for(let i=0;i<820;i++)samples.push(sample(320,2800,0,true));
  const h=new Uint8Array(32);h[15]=3;h[28]=36;h[26]=3000&255;h[27]=3000>>8;h[31]=60;
  const f=new Uint8Array(16);f[4]=1280&255;f[5]=1280>>8;
  const p=B.cat(h,...samples,f);assert.strictEqual(p.length%16,0);
  const a=0x0A40,e=sim.profile(a,p),fp=a/16,lp=e/16-1;
  const en=Uint8Array.of(bcd(59),bcd(11)|0x80,0,31|0x20,12<<4|9,fp&255,(fp>>8&15)|(lp&15)<<4,lp>>4&255);
  sim.mem.set(en,0x03E0);sim.identity(42,0x03E0,0x03E0);
  const r=await run(sim);
  assert.strictEqual(r.dives.length,1);
  const d=r.dives[0];
  assert.strictEqual(d.start,'2025-12-31T23:59');assert.strictEqual(d.duration,824*60);
  assert.deepStrictEqual(d.gases,[{o2:36,he:0},{o2:21,he:0},{o2:21,he:0}]);
  near(d.maxDepth,24.38);
  /* temperature is stored as steps from the one before: 60, 58, 57, 60 °F */
  [60,58,57,60].forEach((F,i)=>near(d.samples[i].temp,(F-32)*5/9,0.06));
  near(d.tMin,(57-32)*5/9,0.06);
  near(d.samples[0].p,206.84);near(d.tanks[0].p1,2800*0.0689475729);
  assert.strictEqual(d.samples[2].deco,true);assert.strictEqual(d.decoSec,60);
  assert(sim.sent.every(c=>c!==0xB1&&c!==0xB8));
  assert(sim.handshakes>=2,'unlocked again during the download');
}

/* ---- 4. decoding only: the layouts the three downloads above do not reach */
function testParsers(){
  /* Aqualung i470TC: 16-byte samples stamped with the elapsed time, oxygen in every other byte, pressure late in the sample */
  let m=P.byId(0x4743);
  let e=Uint8Array.of(bcd(7)|0x80,bcd(9),0,0x29,0,0x60,0,0x60);     /* 18 September 2027, 09:07 */
  let h=new Uint8Array(48);h[0x28-8]=28;h[0x28-8+2]=80;h[42]=3200&255;h[43]=3200>>8;h[47]=77;
  const st=(mi,se,ft16,psi,F)=>{const s=new Uint8Array(16);s[0]=bcd(mi);s[2]=bcd(se);s[3]=F;s[4]=ft16&255;s[5]=ft16>>8;s[10]=psi&255;s[11]=psi>>8;return s};
  let f=new Uint8Array(16);f[4]=800&255;f[5]=800>>8;
  let d=P.parse(B.cat(e,h,st(0,10,320,3190,77),st(0,10,320,3190,77),st(1,5,800,3100,75),st(12,0,160,1500,76),f),m);
  assert.strictEqual(d.start,'2027-09-18T09:07');
  assert.deepStrictEqual(d.samples.map(s=>s.t),[10,65,720]);assert.strictEqual(d.duration,720);
  assert.deepStrictEqual(d.gases,[{o2:28,he:0},{o2:80,he:0},{o2:21,he:0}]);
  near(d.samples[1].d,15.24);near(d.samples[1].p,3100*0.0689475729);near(d.tMin,(75-32)*5/9,0.06);near(d.maxDepth,15.24);
  assert.throws(()=>P.parse(B.cat(e,h,st(1,5,800,3100,75),st(0,10,320,3190,77),f),m),/logbook could not be read/);

  /* Aqualung i750TC: the number of gases comes from a flag byte, and a tank switch holds whole psi, low byte first */
  m=P.byId(0x455A);
  e=new Uint8Array(16);e[0]=bcd(15);e[1]=bcd(3)|0x80;e[8]=6;e[9]=21;e[10]=26;
  h=new Uint8Array(64);h[0x1F-16]=0;h[0x2A-16]=30;h[0x2B-16]=99;h[0x39-16]=0x08;h[63]=66;
  const big=(ft16,psi,F)=>{const s=new Uint8Array(16);s[0]=1;s[2]=ft16&255;s[3]=ft16>>8;s[4]=psi&255;s[5]=psi>>8;s[11]=F;return s};
  const sw=new Uint8Array(16);sw[0]=0xAA;sw[1]=2;sw[6]=1234&255;sw[7]=1234>>8;
  d=P.parse(B.cat(e,h,big(640,2000,66),sw,big(640,1230,65),f),m);
  assert.strictEqual(d.start,'2026-06-21T15:15');
  assert.deepStrictEqual(d.gases,[{o2:30,he:0},{o2:99,he:0}]);
  assert.strictEqual(d.water,'salt');assert.strictEqual(d.tanks.length,2);near(d.tanks[1].p0,1230*0.0689475729);
  assert.strictEqual(d.samples[1].p,undefined);

  /* a year stored as one digit is moved into the right decade */
  m=P.byId(0x4648);
  e=Uint8Array.of(0,bcd(1),0,1,0x15,0,0,0);
  d=P.parse(B.cat(e,new Uint8Array(48),Uint8Array.of(1,0,0,70,16,0,0,0),new Uint8Array(8),new Uint8Array(16)),m,new Date(2026,11,8));
  assert.strictEqual(d.start,'2025-01-01T01:00');
  d=P.parse(B.cat(Uint8Array.of(0,bcd(1),0,1,0x18,0,0,0),new Uint8Array(48),Uint8Array.of(1,0,0,70,16,0,0,0),new Uint8Array(8),new Uint8Array(16)),m,new Date(2026,11,8));
  assert.strictEqual(d.start,'2018-01-01T01:00');
}

/* ---- 5. recognising the family */
function testMatch(){
  const name=n=>{const p=DC.pick({name:n,services:[]});return p&&p.driver.id==='pelagic'?p.model:null};
  assert.strictEqual(name('FQ001124'),'Aqualung i770R');
  assert.strictEqual(name('fq001124'),'Aqualung i770R');
  assert.strictEqual(name('FH012345'),'Aqualung i300C');
  assert.strictEqual(name('FI000001'),'Aqualung i200C');assert.strictEqual(name('GI000001'),'Aqualung i200C');
  assert.strictEqual(name('ER123456'),'Oceanic Pro Plus X');assert.strictEqual(name('EZ123456'),'Aqualung i750TC');
  assert.strictEqual(name('FG123456'),'Sherwood Sage');assert.strictEqual(name('GB123456'),'Sherwood Beacon');
  assert.strictEqual(name('FR123456'),'Aqualung i550C');assert.strictEqual(name('FS123456'),'Oceanic Geo 4.0');
  assert.strictEqual(name('FT123456'),'Oceanic Veo 4.0');assert.strictEqual(name('FU123456'),'Sherwood Wisdom 4');
  assert.strictEqual(name('FV123456'),'Oceanic Pro Plus 4');assert.strictEqual(name('GC123456'),'Aqualung i470TC');
  assert.strictEqual(name('GK123456'),'Oceanic Geo Air');
  /* the newer Pelagic protocol (DSX, i330R) and the serial-only models are not this driver's */
  for(const n of['GA123456','GD123456','GM123456','FN123456','FQ00112X','FQ','XFQ001124','Perdix 1234','',' FQ001124'])assert.strictEqual(name(n),null,n);
  assert.strictEqual(P.MODELS.length,15);
  assert.strictEqual(P.fromVersion(B.bytes('AQUA200C 1A 1024')).model.id,0x4749);
  assert.strictEqual(P.fromVersion(B.bytes('AQUA200C 1A 512K')).model.id,0x4649);
  assert.strictEqual(P.fromVersion(B.bytes('OCEANOCX 2B \x01\x02\x03\x04')).fw,'2B');
  assert.strictEqual(P.fromVersion(B.bytes('OCEATOM3 1A 1024')),null);
  const ch=DC.channel([{uuid:'cb3c4555-d670-4670-bc20-b61dbc851e9a',chars:[{uuid:'a',props:['write']},{uuid:'b',props:['notify']}]}],DC.drivers.find(d=>d.id==='pelagic'));
  assert.strictEqual(ch.write,'a');
}

(async()=>{
  testMatch();testParsers();
  await testI300C();await testI770R();await testProPlus4();
  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
