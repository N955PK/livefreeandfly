/* Deep Six Excursion and its siblings (Crest CR-4, Genesis Centauri, Scorpena Alpha).

   Every exchange is one packet each way: group, command, direction, payload length, payload, and a checksum that is the
   inverted sum of everything before it. The answer comes back with the group raised by one. Dives are numbered; each has a
   header (which carries the start time, also the fingerprint) and a profile fetched in pieces by offset. Two log formats
   exist: the original one (version 0, fixed sample records) and a later one (self-describing samples and events). */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B,C=DC.C;

const NAMES={excursion:'Deep Six Excursion','crest-cr4':'Crest CR-4',centauri:'Genesis Centauri',alpha:'Scorpena Alpha'};
const READ=1,WRITE=0;
const INFO=0xA0,SETTINGS=0xB0,DIVE=0xC0;
const FP_AT=12,FP_LEN=6,HEADER_MIN=128,HEADER_V0=156;
const TIMEOUT=3000;

function bad(text){const e=new Error(text||'The dive computer sent something unexpected.');e.protocol=true;return e}
const sum=a=>C.add8(a)^0xFF;

function frame(grp,cmd,dir,data){
  const d=data||[],p=new Uint8Array(d.length+5);
  p[0]=grp;p[1]=cmd;p[2]=dir;p[3]=d.length;p.set(d,4);
  p[p.length-1]=sum(p.subarray(0,p.length-1));
  return p;
}
/* takes an answer apart, checking it is the one asked for; returns its payload */
function unframe(p,grp,cmd,dir,max){
  if(p.length<4||p[0]!==grp||p[1]!==cmd||p[2]!==dir)throw bad();
  const n=p[3];
  if(p.length<n+5)throw bad();
  if(p[n+4]!==sum(p.subarray(0,n+4)))throw bad('The dive computer\'s answer was garbled. Please try again.');
  if(n>max)throw bad();
  return p.slice(4,4+n);
}
async function ask(io,grp,cmd,dir,data,max){
  await io.write(frame(grp,cmd,dir,data));
  return unframe(await io.read(TIMEOUT),grp+1,cmd,dir,max);
}
/* an answer shorter than expected is read as if padded with zeros, as the reference does */
const padded=(a,n)=>{if(a.length>=n)return a;const o=new Uint8Array(n);o.set(a);return o};
const le=(v,n)=>Array.from({length:n},(_,i)=>(v>>>(8*i))&255);

/* ---- the log format */

/* where things sit in the header, for each of the two formats */
const V0={size:156,mode:4,rate:24,salinity:-1,time:12,duration:20,max:28,tMin:32,avg:-1,fw:48,atm:56,gf:-1};
const V1={size:129,mode:4,rate:5,salinity:7,time:12,duration:19,max:29,tMin:31,avg:33,fw:35,atm:45,gf:127};
const MODES=['oc-rec','gauge','free','ccr'];

/* depths are stored as absolute pressure in millibar */
const metres=(mbar,atm,density)=>(mbar-atm)*100/(density*9.80665);
const round=(v,n)=>{const k=Math.pow(10,n);return Math.round(v*k)/k};

function samplesV0(data,L){
  /* firmware D01-4C only writes the depth-and-temperature record, and some of those run two bytes long */
  const old=B.ascii(data.subarray(L.fw,L.fw+6))==='D01-4C';
  const top=old?2:5;
  const step=B.u32le(data,L.rate),atm=B.u32le(data,L.atm);
  const out=[];let t=0,o=L.size;
  while(o+1<data.length){
    const type=data[o];
    if(type<1||type>top)throw bad('This dive\'s data is damaged.');
    let len=type===1||type===4?8:6;
    if(o+len>data.length)break;
    if(type===2){
      t+=step;
      const s={t,d:round(metres(B.u16le(data,o+2),atm,1024),2)};
      const temp=B.u16le(data,o+4);
      if(old){if(temp>1300)len=8;else if(temp>=10)s.temp=temp/10}
      else s.temp=temp/10;
      out.push(s);
    }
    o+=len;
  }
  return out;
}

function samplesV1(data,L,gases){
  const bounds=n=>{if(n>data.length)throw bad('This dive\'s data is damaged.')};
  const damaged=()=>bad('This dive\'s data is damaged.');
  const head=data[2];
  if(head<L.size)throw damaged();
  const step=data[L.rate],atm=B.u16le(data,L.atm),density=1000+data[L.salinity]*10;
  let o=head;
  bounds(o+1);
  /* the list of values that ride along with the depth: kind, size, and how often (every n-th sample) */
  const nv=data[o++];
  if(nv>7)throw damaged();
  bounds(o+3*nv);
  const values=[];
  for(let i=0;i<nv;i++,o+=3){
    const v={type:data[o],size:data[o+1],every:data[o+2]};
    if(v.every&&((v.type===0||v.type===2)&&v.size!==2||v.type===1&&v.size!==7))throw damaged();
    values.push(v);
  }
  bounds(o+1);
  /* and the list of events a sample can carry: kind and size */
  const ne=data[o++];
  if(ne>7)throw damaged();
  bounds(o+2*ne);
  const events=[];
  for(let i=0;i<ne;i++,o+=2){
    const e={type:data[o],size:data[o+1]};
    if(e.type===8&&e.size!==1||e.type===7&&e.size!==3||e.type===9&&e.size!==4&&e.size!==2||e.type===10&&e.size!==6)throw damaged();
    events.push(e);
  }
  const out=[];let t=0,count=0;
  while(o+3<=data.length){
    count++;t+=step;
    const s={t,d:round(metres(B.u16le(data,o),atm,density),2)};
    out.push(s);
    const len=data[o+2];o+=3;
    bounds(o+len);
    if(len){
      if(len<2)throw damaged();
      const mask=B.u16le(data,o);let at=2;
      for(const e of events){
        if(!(mask&(1<<e.type)))continue;
        if(at+e.size>len)throw damaged();
        const p=o+at;
        if(e.type===7){
          /* a gas change names the gas by slot and mix; the list of gases is built from these */
          const id=data[p],o2=data[p+1],he=data[p+2];
          let k=gases.findIndex(g=>g.id===id&&g.o2===o2&&g.he===he);
          if(k<0){if(gases.length>=20)throw damaged();k=gases.push({id,o2,he})-1}
          s.gas=k;
        }else if(e.type===10){
          /* the computer missed some samples: skip ahead to the time it gives */
          const stamp=B.u32le(data,p+2);
          if(stamp<t)throw damaged();
          count+=B.u16le(data,p);t=stamp;
        }
        at+=e.size;
      }
      o+=len;
    }
    for(const v of values){
      if(!v.every||count%v.every)continue;
      bounds(o+v.size);
      if(v.type===0)s.temp=B.u16le(data,o)/10;
      else if(v.type===1)s.deco=!!(data[o]&2);
      o+=v.size;
    }
  }
  return out;
}

/* one dive (header followed by profile) into the shape Slate wants */
function parse(data){
  if(data.length<HEADER_MIN)throw bad('This dive\'s data is damaged.');
  const v0=data[3]===0,L=v0?V0:V1;
  if(data.length<L.size)throw bad('This dive\'s data is damaged.');
  const atm=B.u16le(data,L.atm);
  const density=L.salinity<0?1024:1000+data[L.salinity]*10;
  const t=data.subarray(L.time,L.time+6);
  const mode=MODES[data[L.mode]];
  if(!mode)throw bad('This dive\'s data is damaged.');
  const gases=[];
  const samples=v0?samplesV0(data,L):samplesV1(data,L,gases);
  let decoSec=0,prev=0;
  for(const s of samples){if(s.deco)decoSec+=s.t-prev;prev=s.t}
  const d={
    fp:B.hex(data.subarray(FP_AT,FP_AT+FP_LEN)),
    start:B.stamp(2000+t[0],t[1],t[2],t[3],t[4]),
    duration:B.u32le(data,L.duration),
    maxDepth:round(metres(B.u16le(data,L.max),atm,density),2),
    tMin:B.u16le(data,L.tMin)/10,
    mode,
    water:density===1000?'fresh':'salt',
    surfP:atm/1000,
    fw:B.ascii(data.subarray(L.fw,L.fw+6)),
    samples
  };
  if(L.avg>=0)d.avgDepth=round(metres(B.u16le(data,L.avg),atm,density),2);
  if(L.gf>=0)d.gf=[data[L.gf],data[L.gf+1]];
  if(gases.length)d.gases=gases.map(g=>({o2:g.o2,he:g.he}));
  if(samples.some(s=>'deco' in s))d.decoSec=decoSec;
  return d;
}

/* ---- the download */

async function download(io,ctx){
  await io.sleep(300);io.purge();
  ctx.progress('Connecting…');
  await ask(io,SETTINGS,0x28,WRITE,null,0);
  const hw=padded(await ask(io,INFO,0x01,READ,null,6),6);
  const sw=padded(await ask(io,INFO,0x02,READ,null,6),6);
  const sn=padded(await ask(io,INFO,0x03,READ,null,12),12);
  /* the serial number is the run of digits after a three-letter prefix */
  const digits=(String.fromCharCode(...sn.subarray(3)).match(/^\d+/)||[''])[0];
  const serial=digits?String(parseInt(digits,10)):'';
  ctx.log('Hardware '+B.ascii(hw)+', software '+B.ascii(sw)+', serial '+serial);

  /* from firmware 6 on, the computer counts its dives and is asked for the number of the one before */
  const newer=B.ascii(sw.subarray(0,3))==='D01'&&sw[4]>=0x36;
  let count,last;
  if(newer){
    count=B.u16le(padded(await ask(io,DIVE,0x05,READ,null,2),2),0);
    last=B.u16le(padded(await ask(io,DIVE,0x06,READ,null,4),4),0);
  }else{
    count=last=B.u16le(padded(await ask(io,INFO,0x04,READ,[0,0],2),2),0);
  }
  ctx.log(count+' dives, the last is number '+last);

  let number=last;
  for(let i=0;i<count;i++){
    if(ctx.cancelled())return;
    if(newer){
      if(i>0)number=B.u32le(padded(await ask(io,DIVE,0x08,READ,le(number,4),4),4),0);
    }else number=count-i;
    ctx.progress('Downloading dive '+(i+1)+' of '+count+'…');

    const head=await ask(io,DIVE,0x02,READ,le(number,2),255);
    if(head.length<HEADER_MIN||head.length!==(newer?head[2]:HEADER_V0))throw bad();
    const fp=B.hex(head.subarray(FP_AT,FP_AT+FP_LEN));
    if(ctx.known(fp)){ctx.log('Dive '+number+' is already in the logbook.');return}

    const length=B.u32le(head,8);
    const data=new Uint8Array(head.length+length);
    data.set(head);
    let off=0;
    while(off<length){
      if(ctx.cancelled())return;
      const part=await ask(io,DIVE,0x03,READ,le(number,2).concat(le(off,4)),255);
      if(!part.length)throw bad();
      /* the last piece is padded out */
      const n=Math.min(part.length,length-off);
      data.set(part.subarray(0,n),head.length+off);
      off+=n;
    }
    const d=parse(data);
    if(serial)d.serial=serial;
    ctx.dive(d);
  }
}

function match(dev){return NAMES[String(dev.name||'').toLowerCase()]||null}

DC.register({
  id:'deepsix',
  brand:'Deep Six',
  models:Object.values(NAMES),
  match,
  download
});
if(typeof module!=='undefined')module.exports={match,download,parse,frame,unframe,sum,metres};
})(typeof window!=='undefined'?window:globalThis);
