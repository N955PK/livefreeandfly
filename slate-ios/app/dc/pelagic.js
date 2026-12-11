/* Pelagic dive computers (Aqualung, Oceanic, and Sherwood) that speak the "Atom 2" protocol over Bluetooth LE.

   The computer exposes its memory, and that is all: a version string, then pages of 16 bytes (or 128, or 256 on the bigger
   models) read by page number. The logbook is a ring of fixed-size entries that point into a second ring holding the dive
   profiles. This reader walks the logbook from the newest entry backwards, then fetches each profile and decodes it.

   The facts of the protocol and the log format were learned from libdivecomputer. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B,C=DC.C;

const PAGE=16;
const ACK=0x5A,NAK=0xA5;
const CMD={version:0x84,handshake:0xE5,read1:0xB1,read8:0xB4,read16:0xB8,read16hi:0xF6,quit:0x6A};
const FEET=0.3048,PSI=0.0689475729;

/* waiting times, in milliseconds; the test shortens them */
const tune={timeout:3000,pause:100};

/* ---- memory maps. lb: the logbook ring, pf: the profile ring, es: bytes per logbook entry, big: pages fetched per request,
   high: where the part of memory read in 256-byte pages starts, wide: true where a logbook entry holds two whole 16-bit page
   numbers instead of two packed 12-bit ones */
const LAYOUT={
  atom2a:  {mem:0xFFF0,  high:0,      lb:[0x0240,0x0A40], es:8, pf:[0x0A40,0xFE00],   wide:false,big:1},
  atom2b:  {mem:0x10000, high:0,      lb:[0x0240,0x0A40], es:8, pf:[0x0A40,0xFE00],   wide:false,big:1},
  proplus3:{mem:0x10000, high:0,      lb:[0x03E0,0x0A40], es:8, pf:[0x0A40,0xFE00],   wide:false,big:8},
  oc1:     {mem:0x20000, high:0,      lb:[0x0240,0x0A40], es:8, pf:[0x0A40,0x1FE00],  wide:true, big:1},
  a300cs:  {mem:0x40000, high:0,      lb:[0x0900,0x1000], es:16,pf:[0x1000,0x3FE00],  wide:true, big:16},
  proplusx:{mem:0x440000,high:0x40000,lb:[0x1000,0x10000],es:16,pf:[0x40000,0x440000],wide:true, big:16},
  i770r:   {mem:0x640000,high:0x40000,lb:[0x2000,0x10000],es:16,pf:[0x40000,0x640000],wide:true, big:16}
};

/* ---- how each model writes a dive. Three families share most of it:
   SMALL  wrist computers without a tank transmitter, 8-byte samples
   AIR    air-integrated ones with 8-byte samples
   BIG    the colour-screen ones with 16-byte samples
   Fields: head = bytes before the first sample (the logbook entry included); date = which of three date packings;
   gas = where the oxygen percentages are ('h' = in the last 8 bytes of the header) and how many; ss = sample size;
   ivl = where the sample interval is; temp = byte of a sample holding °F, or 'step' where samples only hold a change;
   press = how tank pressure is stored, if at all; p0 = where in the header sample the starting pressure is;
   swap = 'low' where a tank-switch record holds the pressure low byte first in whole psi (otherwise high byte first, in 2 psi);
   depth = byte of a sample where depth starts; deco = [byte whose bits hold the required stop, which bits] */
const SMALL={date:'b',gas:{at:'h',n:3,step:1},ss:8,ivl:0x17,temp:3,press:null,p0:2,depth:4,deco:[7,0xF0]};
const AIR={date:'a',gas:{at:'h',n:3,step:1},ss:8,ivl:0x17,temp:'step',press:'x5',p0:2,depth:2,deco:[5,0xF0]};
const BIG={date:'c',gas:{at:0x2A,n:'flags',step:1},ss:16,ivl:0x1F,temp:11,press:'word',swap:'low',p0:2,depth:2,deco:[15,0x70]};
const model=(id,name,version,layout,base,more)=>Object.assign({id,name,version,layout:LAYOUT[layout]},base,more);
/* In a version string '?' stands for a byte that varies; the first run of them is the firmware revision. */
const MODELS=[
  model(0x4552,'Oceanic Pro Plus X','OCEANOCX ?? ????','proplusx',BIG,{head:48,gas:{at:0x24,n:4,step:1},swap:null,roomy:true}),
  model(0x455A,'Aqualung i750TC',   'AQUAI750 ?? 2048','a300cs',  BIG,{head:80,p0:16,water:true}),
  model(0x4647,'Sherwood Sage',     'SWDRAGON ?? 2048','a300cs',  BIG,{head:80}),
  model(0x4742,'Sherwood Beacon',   'SWBEACON ?? 2048','a300cs',  BIG,{head:80}),
  model(0x4651,'Aqualung i770R',    'AQUA770R ?? ????','i770r',   BIG,{head:80,gas:{at:0x30,n:4,step:2},swap:null,water:true,roomy:true,summary:true}),
  model(0x4648,'Aqualung i300C',    'AQUA300C ?? 512K','atom2b',  SMALL,{head:56}),
  model(0x4649,'Aqualung i200C',    'AQUA200C ?? 512K','atom2a',  SMALL,{head:56}),
  model(0x4653,'Oceanic Geo 4.0',   'OCEGEO40 ?? 512K','atom2b',  SMALL,{head:56}),
  model(0x4654,'Oceanic Veo 4.0',   'VEOSMART ?? 512K','atom2b',  SMALL,{head:56}),
  model(0x4749,'Aqualung i200C',    'AQUA200C ?? 1024','oc1',     SMALL,{head:40,date:'a'}),
  model(0x4743,'Aqualung i470TC',   'AQUA470C ?? 1024','oc1',     SMALL,{head:56,date:'a',gas:{at:0x28,n:3,step:2},ss:16,press:'late',clock:true}),
  model(0x474B,'Oceanic Geo Air',   'GEOAIR   ?? 1024','oc1',     SMALL,{head:56,date:'a',gas:{at:0x28,n:3,step:2},ss:16,press:'late'}),
  model(0x4652,'Aqualung i550C',    'AQUA550C ?? 1024','oc1',     AIR,{head:40}),
  model(0x4655,'Sherwood Wisdom 4', 'WISDOM04 ?? 1024','oc1',     AIR,{head:40,gas:{at:'h',n:1,step:1}}),
  model(0x4656,'Oceanic Pro Plus 4','PROPLUS4 ?? 512K','proplus3',AIR,{head:40,date:'b',crc2:true,rehandshake:true})
];
const byId=id=>MODELS.find(m=>m.id===id)||null;

/* ---- recognising one. These computers advertise two letters, which are the model number spelled as text, followed by the
   serial number in digits, e.g. 'FQ001124' for an i770R. The six digits are also the key that unlocks the download. */
function fromName(name){
  const m=/^([A-Za-z]{2})(\d{6,})$/.exec(String(name||''));
  if(!m)return null;
  const p=m[1].toUpperCase();
  return byId(p.charCodeAt(0)<<8|p.charCodeAt(1));
}

function fromVersion(v){
  for(const m of MODELS){
    let ok=true,fw=[],run=0;
    for(let i=0;i<PAGE&&ok;i++){
      const c=m.version.charCodeAt(i);
      if(c!==63){ok=c===v[i];continue}
      if(i===0||m.version.charCodeAt(i-1)!==63)run++;
      if(run===1)fw.push(v[i]);
    }
    if(ok)return{model:m,fw:fw.every(x=>x>=0x20&&x<0x7F)?String.fromCharCode(...fw):B.hex(fw)};
  }
  return null;
}

/* ---- errors. `again` marks the ones worth a second try: a garbled or missing answer, as opposed to a lost link. */
function garbled(detail){const e=new Error('The dive computer sent something unexpected.');e.again=true;e.detail=detail;return e}
function refused(){const e=new Error('The dive computer refused the request.');e.refused=true;return e}
function badLog(detail){const e=new Error('The dive computer\'s logbook could not be read.');e.detail=detail;return e}

/* ---- the link. Every Bluetooth packet is: 0xCD, a status byte, the number of the command it belongs to, the count of
   data bytes, then up to 16 of them. In the status byte 0x40 is always set, 0x80 marks an answer, 0x20 says more packets
   follow, and the low five bits count the packets of this message. */
class Link{
  constructor(io,ctx){this.io=io;this.ctx=ctx;this.seq=0;this.delay=0}

  async put(bytes){
    for(let o=0,k=0;o<bytes.length;o+=16,k++){
      const n=Math.min(16,bytes.length-o),more=o+n<bytes.length;
      await this.io.write(B.cat([0xCD,0x40|(more?0x20:0)|(k&0x1F),this.seq&0xFF,n],bytes.subarray(o,o+n)));
    }
  }

  async take(){
    const parts=[];
    for(let k=0;;k++){
      const p=await this.io.read(tune.timeout);
      if(p.length<4)throw garbled('short packet');
      if(p[0]!==0xCD)throw garbled('packet start '+p[0]);
      if(p[1]!==(0xC0|(k&0x1F)|(p[1]&0x20)))throw garbled('packet status '+p[1]);
      if(p[2]!==(this.seq&0xFF))throw garbled('packet belongs to another command');
      if(p[3]+4>p.length)throw garbled('packet length');
      parts.push(p.subarray(4,4+p[3]));
      if(!(p[1]&0x20))break;
    }
    return B.cat(...parts);
  }

  /* one command and its answer: the acknowledge byte, then `size` data bytes and `crc` checksum bytes (a plain sum).
     `roomy` allows the answer to be longer than asked for, as two models pad theirs. */
  async once(cmd,ack,size,crc,roomy){
    if(this.delay)await this.io.sleep(this.delay);
    await this.put(cmd);
    const r=await this.take();
    const most=size&&roomy?1+256+crc:1+size+crc;
    if(r.length>most)throw garbled('answer too long');
    if(r.length<1)throw garbled('empty answer');
    if(r[0]!==ack){if(r[0]===(~ack&0xFF))throw refused();throw garbled('answer start '+r[0])}
    if(r.length<1+size+crc)throw garbled('answer too short');
    let out=null;
    if(size){
      const n=r.length-1-crc,body=r.subarray(1,1+n);
      const sent=crc===2?B.u16le(r,1+n):r[1+n],sum=crc===2?C.add16(body):C.add8(body);
      if(sent!==sum)throw garbled('checksum');
      out=body.slice(0,size);
    }
    this.seq++;
    return out;
  }

  async ask(cmd,ack,size,crc,roomy){
    const bytes=Uint8Array.from(cmd);
    for(let tries=0;;tries++){
      try{return await this.once(bytes,ack,size||0,crc||0,roomy)}
      catch(e){
        if(!(e.timeout||e.again)||tries>=2)throw e;
        this.ctx.log('Retrying after: '+(e.detail||e.message));
        if(this.delay<16)this.delay++;
        await this.io.sleep(tune.pause);
        this.io.purge();
      }
    }
  }
}

/* ---- the computer's memory, read through the link one request at a time, keeping the last answer */
class Memory{
  constructor(link,dev){this.link=link;this.dev=dev;this.key=null;this.buf=null;this.fetches=0;this.refresh=null}

  async chunk(addr){
    const L=this.dev.layout,hi=L.high&&addr>=L.high;
    const size=hi?256:L.big*PAGE,base=hi?L.high:0,page=Math.floor((addr-base)/size),key=(hi?'h':'l')+page;
    if(key!==this.key){
      if(this.link.ctx.cancelled())throw new Error('The download was stopped.');
      if(this.refresh&&++this.fetches%50===0)await this.refresh();
      let cmd,crc;
      if(hi){cmd=CMD.read16hi;crc=2}
      else if(L.big===16){cmd=CMD.read16;crc=2}
      else if(L.big===8){cmd=CMD.read8;crc=this.dev.crc2?2:1}
      else{cmd=CMD.read1;crc=1}
      /* low memory is always addressed in 16-byte pages, whatever the size fetched; high memory in 256-byte ones */
      const number=hi?page:page*L.big;
      this.buf=await this.link.ask([cmd,number>>8&0xFF,number&0xFF],ACK,size,crc,this.dev.roomy);
      this.key=key;
    }
    return{buf:this.buf,start:base+page*size,size};
  }

  async read(addr,len){
    const out=new Uint8Array(len);
    for(let got=0;got<len;){
      const c=await this.chunk(addr+got),o=addr+got-c.start,n=Math.min(len-got,c.size-o);
      out.set(c.buf.subarray(o,o+n),got);got+=n;
    }
    return out;
  }
}

/* reads a ring of memory backwards from `addr`, so the newest data comes first */
class Backwards{
  constructor(mem,begin,end,addr){this.mem=mem;this.begin=begin;this.end=end;this.addr=addr}
  async read(len){
    const out=new Uint8Array(len);
    for(let left=len;left>0;){
      if(this.addr===this.begin)this.addr=this.end;
      const n=Math.min(left,this.addr-this.begin);
      out.set(await this.mem.read(this.addr-n,n),left-n);
      this.addr-=n;left-=n;
    }
    return out;
  }
}

/* how far from a to b going forwards round a ring of n bytes; a full turn counts as n when `full`, otherwise as nothing */
function ahead(a,b,n,full){const d=((b-a)%n+n)%n;return d===0&&full?n:d}
const blank=(a,v)=>a.every(x=>x===v);

/* where a logbook entry says its profile lies: [first byte, one past the last byte] */
function profileSpan(e,L){
  const size=L.high?256:PAGE,pages=(L.mem-L.high)/size;
  let first,last;
  if(L.wide){first=B.u16le(e,4);last=B.u16le(e,6)}
  else{first=B.u16le(e,5);last=B.u16le(e,6)>>4}
  const mask=pages>0x4000?0x7FFF:pages>0x2000?0x3FFF:pages>0x1000?0x1FFF:0x0FFF;
  return[L.high+(first&mask)*size,L.high+(last&mask)*size+size];
}

/* ---- decoding one dive: `data` is the logbook entry followed by the profile; m is the model that wrote it */
function parse(data,m,now){
  const size=data.length,FOOT=16;
  if(size<m.head+FOOT)throw badLog('dive too short');
  const head=m.head-8,foot=size-FOOT;

  /* start time: a 12-hour clock with an afternoon flag */
  let y,mo,d;
  if(m.date==='a'){y=((data[5]&0xE0)>>5)+((data[7]&0xE0)>>2);mo=data[3]&0x0F;d=((data[0]&0x80)>>3)+((data[3]&0xF0)>>4)}
  else if(m.date==='b'){y=((data[3]&0xE0)>>1)+(data[4]&0x0F);mo=(data[4]&0xF0)>>4;d=data[3]&0x1F}
  else{y=data[10];mo=data[8];d=data[9]}
  y+=2000;
  const mi=B.bcd(m.date==='a'?data[0]&0x7F:data[0]);
  let h=B.bcd(data[1]&0x1F)%12;if(data[1]&0x80)h+=12;
  /* some firmware keeps only the last digit of the year: pick the latest decade that does not put the dive in the future */
  if(y<2010){
    const ny=(now||new Date()).getFullYear();
    if(ny>=2010){let dec=Math.floor(ny/10)*10;if(y%10>ny%10)dec-=10;y+=dec-2000}
  }
  const start=B.stamp(y,mo,d,h,mi);
  if(!start)throw badLog('impossible date');

  /* gases: a zero means air, and so does 20 */
  const at=m.gas.at==='h'?head+4:m.gas.at;
  let n=m.gas.n;
  if(n==='flags'){const f=data[0x39];n=f&0x04?1:f&0x08?2:f&0x10?3:4}
  const gases=[];
  for(let i=0;i<n;i++){const o=data[at+i*m.gas.step];gases.push({o2:!o||o===20?21:o,he:0})}

  const step=[2,15,30,60][data[m.ivl]&3];
  let temp=data[head+7];
  let hasP=!!m.press,psi=0,tank=1;
  if(hasP){psi=B.u16le(data,head+m.p0);if(psi===10000)hasP=false}

  const samples=[],tanks=[];
  let t=0,extra=0,tMin=null,decoSec=0,last=0;
  const end=size-FOOT;
  for(let o=m.head;o+m.ss<=end;){
    const s=data.subarray(o,o+m.ss);
    if(blank(s,0)||blank(s,0xFF)){o+=m.ss;continue}
    const type=s[0];
    if(type===0xAA){
      /* a switch to another tank, with that tank's pressure */
      tank=s[1]&3;
      psi=m.swap==='low'?(s[7]<<8|s[6])&0x0FFF:((s[4]<<8|s[5])&0x0FFF)*2;
      o+=m.ss;continue;
    }
    if(type===0xBB){
      /* time spent at the surface in the middle of the dive, as minutes and seconds; this record is always 16 bytes */
      if(o+PAGE>end)throw badLog('surface record runs past the end');
      const surf=60*B.bcd(data[o+1])+B.bcd(data[o+2]);
      for(let i=Math.floor(surf/step);i>0;i--){t+=step;samples.push({t,d:0})}
      extra+=surf;o+=PAGE;continue;
    }
    if(m.clock){
      /* this model stamps each sample with the time since the start instead of keeping a fixed pace */
      const stamp=B.bcd(s[1]&0x0F)*3600+B.bcd(s[0])*60+B.bcd(s[2])+extra;
      if(stamp<t)throw badLog('time runs backwards');
      if(stamp===t){o+=m.ss;continue}
      t=stamp;
    }else t+=step;
    const smp={t};

    if(m.temp==='step'){const dt=(s[7]&0x0C)>>2;if(~s[5]&0x04)temp-=dt;else temp+=dt}
    else temp=s[m.temp];
    smp.temp=Math.round((temp-32)*50/9)/10;
    if(tMin===null||smp.temp<tMin)tMin=smp.temp;

    if(hasP){
      if(m.press==='late')psi=(s[10]|s[11]<<8)&0x0FFF;
      else if(m.press==='x5')psi=((s[0]&3)<<8|s[1])*5;
      else psi=B.u16le(s,4);
      if(tank){
        const bar=Math.round(psi*PSI*100)/100;
        if(!tanks[tank-1])tanks[tank-1]={p0:bar,p1:bar};else tanks[tank-1].p1=bar;
        if(tank===1)smp.p=bar;
      }
    }

    smp.d=Math.round(((s[m.depth]|s[m.depth+1]<<8)&0x0FFF)/16*FEET*100)/100;

    smp.deco=(s[m.deco[0]]&m.deco[1])!==0;
    if(smp.deco)decoSec+=t-last;
    last=t;
    samples.push(smp);o+=m.ss;
  }

  const dive={
    start,
    duration:m.summary?(B.u16le(data,foot)&0x7FFF)*60:t,
    maxDepth:Math.round((B.u16le(data,foot+4)&0x0FFF)/16*FEET*100)/100,
    mode:'oc-rec',gases,decoSec,samples
  };
  if(m.summary)dive.tMin=Math.round((data[foot+6]-32)*50/9)/10;
  else if(tMin!==null)dive.tMin=tMin;
  if(m.water)dive.water=data[0x18]&0x80?'fresh':'salt';
  const used=tanks.filter(Boolean);
  if(used.length)dive.tanks=used;
  return dive;
}

/* ---- the conversation */
async function unlock(link,io,ctx){
  const name=String(io.name||'');
  if(name.length<8)throw new Error('The dive computer\'s Bluetooth name is not the kind expected, so it cannot be unlocked.');
  const key=new Uint8Array(8);
  for(let i=0;i<6;i++)key[i]=(name.charCodeAt(i+2)-48)&0xFF;
  try{await link.ask([CMD.handshake,...key,C.add8(key)],ACK)}
  catch(e){if(!e.refused)throw e;ctx.log('The computer does not use the unlock step.')}
}

async function download(io,ctx){
  const link=new Link(io,ctx);
  io.purge();
  ctx.progress('Connecting…');
  /* two models pad their answers; which one this is can only be told from the name at this point */
  const named=fromName(io.name);
  const version=await link.ask([CMD.version],ACK,PAGE,1,!!(named&&named.roomy));
  ctx.log('Version: '+B.hex(version)+' "'+B.ascii(version)+'"');
  await unlock(link,io,ctx);

  /* the version string says how the memory is laid out; the name is the fallback for a firmware not seen before */
  const seen=fromVersion(version);
  const dev=seen?seen.model:named;
  if(!dev)throw new Error('This dive computer is not one Slate can read yet.');
  if(!seen)ctx.log('Unknown version string; going by the Bluetooth name: '+dev.name);
  const L=dev.layout,mem=new Memory(link,dev);
  if(dev.rehandshake)mem.refresh=async()=>{
    /* this model locks itself again after a while, so it is unlocked afresh every 50 requests */
    try{await link.ask([CMD.version],ACK,PAGE,1,dev.roomy);await unlock(link,io,ctx)}catch(e){ctx.log('Unlocking again failed: '+e.message)}
  };

  try{
    /* page 0 holds the model number and the serial number; the dives are decoded by that model number */
    const id=await mem.read(0,PAGE);
    const who=byId(B.u16be(id,8))||dev;
    if(who!==dev)ctx.log('Memory says model '+who.name+'; version string says '+dev.name);
    const serial=String(B.bcd(id[10])*10000+B.bcd(id[11])*100+B.bcd(id[12]));
    const fw=seen?seen.fw:undefined;
    ctx.log('Model 0x'+B.u16be(id,8).toString(16)+', serial '+serial+', firmware '+fw);

    const ptr=await mem.read(0x40,PAGE);
    let lbBegin=B.u16le(ptr,4);
    const lbEnd=B.u16le(ptr,6)+L.es;
    ctx.log('Logbook from 0x'+lbBegin.toString(16)+' to 0x'+lbEnd.toString(16));
    if(lbEnd<L.lb[0]||lbEnd>L.lb[1])throw badLog('logbook end pointer');
    /* a bad start pointer is survivable: take the whole ring */
    if(lbBegin<L.lb[0]||lbBegin>L.lb[1])lbBegin=lbEnd;
    const lbSize=ahead(lbBegin,lbEnd,L.lb[1]-L.lb[0],true);

    /* the logbook, newest entry first, until one Slate already has */
    ctx.progress('Reading the logbook…');
    const entries=[],ring=new Backwards(mem,L.lb[0],L.lb[1],lbEnd);
    for(let got=0;got+L.es<=lbSize;got+=L.es){
      if(ctx.cancelled())return;
      const e=await ring.read(L.es);
      if(blank(e,0xFF))continue;
      if(ctx.known(B.hex(e)))break;
      entries.push(e);
    }
    ctx.log(entries.length+' new dive(s)');

    /* the profiles lie end to end in their ring, so they are read backwards in one pass, newest first */
    const pfSize=L.pf[1]-L.pf[0];
    let stream=null,prev=0,room=pfSize,skipped=0;
    for(let i=0;i<entries.length;i++){
      if(ctx.cancelled())return;
      const e=entries[i],[b,en]=profileSpan(e,L);
      if(b<L.pf[0]||b>L.pf[1]||en<L.pf[0]||en>L.pf[1]){ctx.log('Dive '+(i+1)+' points outside the profile memory; skipped.');skipped++;continue}
      if(!stream){stream=new Backwards(mem,L.pf[0],L.pf[1],en);prev=en}
      let len=ahead(b,en,pfSize,true);
      const gap=ahead(en,prev,pfSize,false);
      if(gap)ctx.log('Gap of '+gap+' bytes before dive '+(i+1));
      /* older profiles than this have been overwritten by newer dives */
      if(len+gap>room){ctx.log('The profiles of the remaining '+(entries.length-i)+' dive(s) are no longer in memory.');break}
      ctx.progress('Downloading dive '+(i+1)+' of '+entries.length+'…');
      const raw=await stream.read(len+gap);
      room-=len+gap;prev=b;
      if(L.high){
        /* these models write whole 256-byte blocks; the entry says how many 16-byte pages of them are really used */
        const v=B.u16le(e,12),used=(((v&0xE000)>>1|v&0x0FFF)+1)*PAGE;
        if(len>used)len=used;
      }
      const dive=parse(B.cat(e,raw.subarray(0,len)),who);
      dive.fp=B.hex(e);dive.serial=serial;if(fw)dive.fw=fw;
      ctx.dive(dive);
    }
    if(skipped)throw badLog(skipped+' dive(s) pointed outside the profile memory');
  }finally{
    /* say goodbye so the computer leaves download mode; it answers this one with the "no" byte */
    try{await link.ask([CMD.quit,0x05,0xA5,0x00],NAK)}catch(e){ctx.log('Closing: '+e.message)}
  }
}

DC.register({
  id:'pelagic',
  brand:'Aqualung, Oceanic, Sherwood',
  models:MODELS.map(m=>m.name).filter((n,i,a)=>a.indexOf(n)===i),
  match(dev){const m=fromName(dev.name);return m?m.name:null},
  download
});

if(typeof module!=='undefined')module.exports={MODELS,LAYOUT,CMD,ACK,NAK,tune,fromName,fromVersion,profileSpan,parse,ahead,byId};
})(typeof window!=='undefined'?window:globalThis);
