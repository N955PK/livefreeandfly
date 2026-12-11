/* Divesoft Freedom and Liberty.

   The computer speaks in messages. A message is cut into packets of at most 256 bytes of content, each with a six-byte head
   (a counter, flags, the message type, the length) and a checksum at the end. Each packet travels as one frame on a byte
   stream: a 0x7E before and after, and any 0x7E or 0x7D inside it replaced by 0x7D and the byte with one bit flipped. The
   Bluetooth packets carry that stream in pieces of any size.

   A download is: say hello, ask for the version, ask for the list of dives (newest first, a hundred at a time; each entry
   carries the dive's fingerprint and a copy of its header), then ask for each dive's log. A log is a header (32 bytes in the
   older format, 64 in the newer) followed by 16-byte records: depth points, settings, events, and measurements. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B,C=DC.C;

const FLAG=0x7E,ESC=0x7D,FLIP=0x20;
const CHUNK=244;                 // the most bytes handed to the radio at once
const TIMEOUT=3000;
const MAXDATA=256;               // content bytes in one packet
const LAST=0x40,REQUEST=0x80;    // packet flags: the message ends here; this packet comes from the app

const MSG={CONNECT:2,CONNECTED:3,VERSION:4,VERSION_RSP:5,DIVE_DATA:64,DIVE_DATA_RSP:65,DIVE_LIST:66,DIVE_LIST_V1:67,DIVE_LIST_V2:71};
const SIG_V1=0x45766944,SIG_V2=0x45566944;   // 'DivE' and 'DiVE'
const HEAD_V1=32,HEAD_V2=64,REC=16,FP=20,PAGE=100;
const NONE=0xFFFFFFFF;
const Y2K=946684800;             // the log counts seconds from 2000-01-01

const ODD='The dive computer sent something unexpected.';
const DAMAGED='The data from the dive computer arrived damaged. Please try again.';
const BADLOG='A dive on the computer could not be read.';

/* ---- the byte stream */

function wrap(packet){
  const out=[FLAG];
  for(const c of packet){if(c===FLAG||c===ESC)out.push(ESC,c^FLIP);else out.push(c)}
  out.push(FLAG);
  return Uint8Array.from(out);
}

class Link{
  constructor(io){this.io=io;this.rest=new Uint8Array(0);this.pos=0;this.seq=0}
  async sendFrame(packet){await this.io.send(wrap(packet),Math.min(CHUNK,this.io.mtu||20))}
  /* the next frame: what lies between one 0x7E and the next. Anything before the opening 0x7E is noise. */
  async frame(){
    const out=[];let esc=false,open=false;
    for(;;){
      if(this.pos>=this.rest.length){this.rest=await this.io.read(TIMEOUT);this.pos=0}
      while(this.pos<this.rest.length){
        const c=this.rest[this.pos++];
        if(c===FLAG){
          if(esc)throw new Error(DAMAGED);
          if(open&&out.length)return Uint8Array.from(out);
          open=true;
          continue;
        }
        if(!open)continue;
        if(c===ESC){if(esc)throw new Error(DAMAGED);esc=true;continue}
        out.push(esc?c^FLIP:c);esc=false;
      }
    }
  }
}

/* ---- messages */

function packet(seq,count,last,type,data){
  const p=new Uint8Array(6+data.length+2);
  p[0]=(count&15)<<4|seq&15;
  p[1]=REQUEST|(last?LAST:0);
  p[2]=type&255;p[3]=type>>8;
  p[4]=data.length&255;p[5]=data.length>>8;
  p.set(data,6);
  const crc=C.crc16r(p.subarray(0,6+data.length),0xFFFF,0xFFFF);
  p[6+data.length]=crc&255;p[7+data.length]=crc>>8;
  return p;
}

/* sends one message and collects the answer: {type, data} */
async function exchange(link,type,payload){
  const data=payload||new Uint8Array(0);
  link.seq++;
  let o=0,count=0;
  do{
    const n=Math.min(MAXDATA,data.length-o);
    await link.sendFrame(packet(link.seq,count,o+n===data.length,type,data.subarray(o,o+n)));
    o+=n;count++;
  }while(o<data.length);

  const parts=[];let kind=-1;
  for(count=0;;count++){
    const p=await link.frame();
    if(p.length<8)throw new Error(ODD);
    const len=B.u16le(p,4),t=B.u16le(p,2),flags=p[1];
    if(p[0]!==((count&15)<<4|link.seq&15))throw new Error(ODD);
    if(flags&~LAST)throw new Error(ODD);
    if(len!==p.length-8)throw new Error(ODD);
    if(kind<0)kind=t;else if(kind!==t)throw new Error(ODD);
    if(B.u16le(p,p.length-2)!==C.crc16r(p.subarray(0,p.length-2),0xFFFF,0xFFFF))throw new Error(DAMAGED);
    parts.push(p.subarray(6,p.length-2));
    if(flags&LAST)break;
  }
  return{type:kind,data:B.cat(...parts)};
}

/* a question with one right kind of answer of a fixed size */
async function ask(link,type,payload,size){
  const r=await exchange(link,type,payload);
  if(r.type!==type+1||r.data.length!==size)throw new Error(ODD);
  return r.data;
}

function le32(...v){const o=new Uint8Array(4*v.length);v.forEach((x,i)=>{o[4*i]=x&255;o[4*i+1]=x>>>8&255;o[4*i+2]=x>>>16&255;o[4*i+3]=x>>>24&255});return o}

/* ---- the log of one dive */

const TYPE={POINT:0,CONFIG:6,MEASURE:7,INFO:9};
const CFG={CALIBRATION:2,SERIAL:3,DECO:4,VERSION:5,AI:7,DILUENTS:9};
const MEASURE_TANKS=7;
const EV={MIX:5,DILUENT:23,MODE:24};
const MODE={OC:1,CCR:2,MCCR:3,FREE:4,GAUGE:5,ASCR:6,PSCR:7,BOCCR:8};
const USE={OC:0,OXYGEN:1,DILUENT:2};

const loop=m=>m===MODE.CCR||m===MODE.MCCR||m===MODE.ASCR||m===MODE.PSCR||m===MODE.BOCCR;
const tenBits=v=>v&0x200?v-0x400:v;
const isEvent=t=>(t>=1&&t<=5)||t===TYPE.INFO;
const blank=(a,o)=>{for(let i=0;i<REC;i++)if(a[o+i]!==0xFF)return false;return true};
const find=(list,o2,he,use)=>list.findIndex(g=>g.o2===o2&&g.he===he&&g.use===use);
/* the gas an event names: what is breathed on open circuit, or the diluent on a loop */
function eventGas(a,o,ev){
  const use=ev===EV.DILUENT||(ev===EV.MODE&&loop(a[o+8]))?USE.DILUENT:USE.OC;
  return{o2:a[o+6],he:a[o+7],use};
}

function headerSize(a){
  if(a.length<4)return 0;
  const sig=B.u32le(a,0);
  return sig===SIG_V1?HEAD_V1:sig===SIG_V2?HEAD_V2:0;
}

/* how many 16-byte records follow a header */
function recordCount(h,v2){return v2?B.u32le(h,20):B.u32le(h,16)&0x3FFFF}

function parse(a,log){
  const say=log||(()=>{});
  const hs=headerSize(a);
  if(!hs||a.length<hs)throw new Error(BADLOG);
  if(B.u16le(a,4)!==C.crc16ansi(a.subarray(6,hs),0xFFFF,0))throw new Error(DAMAGED);
  const v2=hs===HEAD_V2;

  let duration,mode,tMin,maxDepth,air,avg=null,dilO2=0,dilHe=0,zone=0,serial=null;
  if(v2){
    duration=B.u32le(a,12);mode=a[18];tMin=B.i16le(a,24);maxDepth=B.u16le(a,28);air=B.u16le(a,32);avg=B.u16le(a,38);
    zone=B.i16le(a,40)*60;
    const s1=B.ascii(a.subarray(52,56)),s2=B.ascii(a.subarray(56,64));
    if(s1||s2)serial=s1+'-'+s2;
  }else{
    const m1=B.u32le(a,12),m2=B.u32le(a,16);
    duration=m1&0x1FFFF;mode=m1>>>27&7;tMin=tenBits(m2>>>18&0x3FF);maxDepth=B.u16le(a,20);air=B.u16le(a,24);
    dilO2=a[26];dilHe=a[27];
  }

  /* first pass: the settings, the gases, and the tanks */
  const fromTanks=[],fromDiluents=[],fromEvents=[],tanks=[];
  let deco=null,cells=null,fw=null,lastId=-1;
  for(let o=hs;o+REC<=a.length;o+=REC){
    if(blank(a,o))continue;
    const head=B.u32le(a,o),type=head&15,id=head>>>21&0x3FF;
    if(type===TYPE.CONFIG){
      if(id===CFG.DECO){const m=B.u16le(a,o+4);deco={salt:!!(m&2),vpm:!!(m&0x20),lo:a[o+8],hi:a[o+9]}}
      else if(id===CFG.VERSION)fw=a[o+7]+'.'+a[o+8]+'.'+a[o+9];
      else if(id===CFG.SERIAL){if(!serial)serial=B.ascii(a.subarray(o+4,o+8))+'-'+B.ascii(a.subarray(o+8,o+16))}
      else if(id===CFG.DILUENTS){
        for(let i=0;i<4;i++){
          const st=a[o+6+3*i];
          if(st&1)fromDiluents.push({o2:a[o+4+3*i],he:a[o+5+3*i],use:USE.DILUENT});
        }
      }else if(id===CFG.CALIBRATION)cells=[0,1,2,3].map(i=>B.u16le(a,o+4+2*i));
      else if(id===CFG.AI){
        /* one record per tank with a transmitter, and the gas in it. Some early firmware stored the two rebreather gases
           (10: oxygen, 11: diluent) ten too low; they show up as a number that fails to rise. */
        let gid=a[o+11];
        if(gid<10&&lastId>=0&&gid<=lastId)gid+=10;
        lastId=gid;
        fromTanks.push({o2:a[o+4],he:a[o+5],use:gid===10?USE.OXYGEN:gid===11?USE.DILUENT:USE.OC});
        tanks.push({vol:B.u16le(a,o+6),work:B.u16le(a,o+8),sender:a[o+10],first:0,last:0,used:false});
      }
    }else if(isEvent(type)){
      const ev=B.u16le(a,o+4);
      if(ev===EV.MIX||ev===EV.DILUENT||ev===EV.MODE){
        const g=eventGas(a,o,ev);
        if(find(fromEvents,g.o2,g.he,g.use)<0)fromEvents.push(g);
      }
    }
  }
  const mixes=fromTanks.slice();            // kept in step with the tanks: tank n holds gas n
  const add=g=>{let i=find(mixes,g.o2,g.he,g.use);if(i<0){i=mixes.length;mixes.push(g)}return i};
  fromDiluents.forEach(add);
  let startGas=-1;
  if(loop(mode)&&(dilO2||dilHe))startGas=add({o2:dilO2,he:dilHe,use:USE.DILUENT});
  fromEvents.forEach(add);
  if(mixes.length>12||tanks.length>12)throw new Error(BADLOG);

  /* second pass: the profile. Several records share one second; they are folded into one sample. */
  const raw=[];let cur=null,time=-1,gasNow=-1,sawDeco=false,first=true;
  const breathe=i=>{if(i!==gasNow){cur.gas=i;gasNow=i}};
  for(let o=hs;o+REC<=a.length;o+=REC){
    if(blank(a,o))continue;
    const head=B.u32le(a,o),type=head&15,ts=head>>>4&0x1FFFF,id=head>>>21&0x3FF;
    if(ts!==time){
      if(time>=0&&ts<time){
        /* the clock sometimes slips back a second or two; those records are dropped. More than that is a broken log. */
        if(time-ts>5)throw new Error(BADLOG);
        continue;
      }
      time=ts;cur={t:ts};raw.push(cur);
    }
    if(first){first=false;if(startGas>=0)breathe(startGas)}
    if(type===TYPE.POINT){
      cur.d=B.u16le(a,o+4)/100;
      if(id===0||id===0x3FF){
        cur.temp=tenBits(B.u32le(a,o+8)>>>20&0x3FF)/10;
        cur.deco=B.u16le(a,o+12)!==0;
        sawDeco=true;
      }
    }else if(isEvent(type)){
      const ev=B.u16le(a,o+4);
      if(ev===EV.MIX||ev===EV.DILUENT||ev===EV.MODE){
        const g=eventGas(a,o,ev),i=find(mixes,g.o2,g.he,g.use);
        if(i<0)throw new Error(BADLOG);
        breathe(i);
      }
    }else if(type===TYPE.MEASURE&&id===MEASURE_TANKS){
      /* one byte per transmitter, in steps of 2 bar; 0 and 255 mean no reading */
      for(let s=0;s<12;s++){
        const v=a[o+4+s];
        if(v===0||v===0xFF)continue;
        const k=tanks.findIndex(t=>t.sender===s);
        if(k<0){say('Divesoft: pressure from a transmitter ('+s+') that no tank is set up for; ignored.');continue}
        const t=tanks[k];
        if(!t.used){t.used=true;t.first=v}
        t.last=v;
        if(k===0)cur.p=v*2;
      }
    }
  }
  /* a second with no depth in it hands its gas switch and pressure to the next one that has */
  const samples=[];let held=null;
  for(const s of raw){
    if(s.d===undefined){
      if(s.gas!==undefined||s.p!==undefined){held=held||{};if(s.gas!==undefined)held.gas=s.gas;if(s.p!==undefined)held.p=s.p}
      continue;
    }
    if(held){
      if(held.gas!==undefined&&s.gas===undefined)s.gas=held.gas;
      if(held.p!==undefined&&s.p===undefined)s.p=held.p;
      held=null;
    }
    samples.push(s);
  }
  if(held&&samples.length){
    const s=samples[samples.length-1];
    if(held.gas!==undefined)s.gas=held.gas;
    if(held.p!==undefined)s.p=held.p;
  }

  const dive={
    start:B.stampUnix(B.u32le(a,8)+Y2K+zone),
    duration,
    maxDepth:maxDepth/100,
    tMin:tMin/10,
    surfP:air/10000,             // stored in units of 10 pascal
    samples
  };
  if(!dive.start)throw new Error(BADLOG);
  if(v2)dive.avgDepth=avg/100;
  if(mode===MODE.OC)dive.mode='oc-rec';
  else if(loop(mode))dive.mode='ccr';   // semi-closed rebreathers included: the nearest thing Slate has
  else if(mode===MODE.FREE)dive.mode='free';
  else if(mode===MODE.GAUGE)dive.mode='gauge';
  else if(mode!==0)say('Divesoft: a kind of dive this app does not know ('+mode+').');
  if(deco){
    dive.water=deco.salt?'salt':'fresh';
    if(!deco.vpm)dive.gf=[deco.lo,deco.hi];
  }
  if(mixes.length)dive.gases=mixes.map(g=>({o2:g.o2,he:g.he}));
  if(tanks.length)dive.tanks=tanks.map(t=>{
    const o={};
    if(t.used){o.p0=t.first*2;o.p1=t.last*2}
    if(t.vol<=990&&t.work<=400)o.vol=t.vol/10;   // larger numbers mean the size was never entered
    return o;
  });
  if(sawDeco){
    let sec=0;
    for(let i=0;i+1<samples.length;i++)if(samples[i].deco)sec+=samples[i+1].t-samples[i].t;
    dive.decoSec=sec;
  }
  if(serial)dive.serial=serial;
  if(fw)dive.fw=fw;
  return dive;
}

/* ---- the download */

async function download(io,ctx){
  const link=new Link(io);
  io.purge();
  ctx.progress('Connecting…');

  /* hello: the number 1 (what the reference sends for "compression") and the app's name */
  const hello=await ask(link,MSG.CONNECT,B.cat(Uint8Array.of(1,0),B.bytes('Slate')),36);
  ctx.log('Divesoft: protocol '+hello[2]+'.'+hello[3]+', serial '+B.ascii(hello.subarray(4,20)));

  const ver=await ask(link,MSG.VERSION,null,26);
  const serial=B.ascii(ver.subarray(10,26)),fw=ver[3]+'.'+ver[4]+'.'+ver[5];
  ctx.log('Divesoft: model '+ver[0]+', hardware '+ver[1]+'.'+ver[2]+', software '+fw+', serial '+serial);

  /* the list, newest first, until a dive Slate already has */
  ctx.progress('Reading the logbook…');
  const todo=[];let from=NONE,kind=0,hs=0,done=false;
  for(let page=0;!done&&page<1000;page++){
    if(ctx.cancelled())return;
    const r=await exchange(link,MSG.DIVE_LIST,B.cat(le32(from),Uint8Array.of(1,PAGE)));
    if(r.type!==MSG.DIVE_LIST_V1&&r.type!==MSG.DIVE_LIST_V2)throw new Error(ODD);
    if(!kind){kind=r.type;hs=kind===MSG.DIVE_LIST_V1?HEAD_V1:HEAD_V2}
    else if(kind!==r.type)throw new Error(ODD);
    const size=4+FP+hs;let n=0;
    for(let o=0;o+size<=r.data.length;o+=size,n++){
      const fp=B.hex(r.data.subarray(o+4,o+4+FP));
      if(ctx.known(fp)){done=true;break}
      const header=r.data.slice(o+4+FP,o+size);
      from=B.u32le(r.data,o);
      todo.push({handle:from,fp,header,length:hs+recordCount(header,kind===MSG.DIVE_LIST_V2)*REC});
    }
    if(n<PAGE)done=true;
  }
  ctx.log('Divesoft: '+todo.length+' new dive(s).');

  for(let i=0;i<todo.length;i++){
    if(ctx.cancelled())return;
    const e=todo[i];
    ctx.progress('Downloading dive '+(i+1)+' of '+todo.length+'…');
    const r=await exchange(link,MSG.DIVE_DATA,le32(e.handle,0,e.length));
    if(r.type!==MSG.DIVE_DATA_RSP)throw new Error(ODD);
    /* the log must open with the very header the list showed */
    if(r.data.length<hs||!B.eq(e.header,r.data.subarray(0,hs)))throw new Error(ODD);
    const dive=parse(r.data,t=>ctx.log(t));
    dive.fp=e.fp;
    if(serial)dive.serial=serial;   // the computer's own answer, the same for every dive, over what the log holds
    if(!dive.fw)dive.fw=fw;
    ctx.dive(dive);
  }
}

/* the advertised name starts with the model's name, in any case, as the reference's filter has it */
function match(dev){
  const n=String(dev&&dev.name||'').toLowerCase();
  return n.startsWith('freedom')?'Freedom':n.startsWith('liberty')?'Liberty':null;
}

DC.register({id:'divesoft',brand:'Divesoft',models:['Freedom','Liberty'],match,download});

if(typeof module!=='undefined')module.exports={match,download,parse,wrap,packet,Link,MSG,SIG_V1,SIG_V2};
})(typeof window!=='undefined'?window:globalThis);
