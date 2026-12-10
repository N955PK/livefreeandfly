/* Deepblu Cosmiq+.

   The computer speaks in short lines of text. Each line is a mark ('#' from us, '$' from the computer), then bytes written as
   hexadecimal digits, then a line feed. The bytes are: a command, a check byte that makes all of them add up to zero, the
   number of digits of payload, and the payload.

   The logbook is read in two passes, as the computer expects: first the 36-byte header of each dive, newest first, then the
   depth and temperature profile of each one wanted. The date and time in the header identify the dive. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B,C=DC.C;

const HEADER=36,SAMPLE=4,MAX_PAYLOAD=20;
const FP_AT=6,FP_LEN=6;
const CMD={count:0x40,header:0x41,headerData:0x42,profile:0x43,profileData:0x44,firmware:0x58,mac:0x5A};
const SCUBA=2,GAUGE=3,FREE=4;
/* pascals per metre of sea water: the header does not say what water the dive was in, so salt water is assumed */
const PA_PER_M=1025*9.80665;
const TIMEOUT=1000;
const ODD='The dive computer sent something unexpected.';

/* ---- lines */
function encode(mark,cmd,payload){
  const p=Uint8Array.from(payload||[]);
  if(p.length>MAX_PAYLOAD)throw new Error('That is too much to send to the dive computer at once.');
  const check=(256-C.add8(p,(cmd+2*p.length)&255))&255;
  const raw=B.cat([cmd,check,2*p.length],p);
  return B.bytes(mark+B.hex(raw).toUpperCase()+'\n');
}
/* the bytes inside one line from the computer, checked; returns the payload */
function decode(line,cmd){
  const n=line.length;
  if(n<8||n%2||line[0]!==0x24||line[n-1]!==0x0A)throw new Error(ODD);
  const text=String.fromCharCode(...line.subarray(1,n-1));
  if(!/^[0-9a-fA-F]+$/.test(text))throw new Error(ODD);
  const raw=B.unhex(text);
  if(raw[0]!==cmd)throw new Error(ODD);
  if(raw[2]%2||raw[2]!==n-8)throw new Error(ODD);
  if(C.add8(raw)!==0)throw new Error('The dive computer\'s answer was garbled. Please try again.');
  return raw.subarray(3);
}
/* a line can arrive split over several packets: collect until the line feed */
async function readLine(io){
  const limit=2+2*(3+MAX_PAYLOAD);
  let line=new Uint8Array(0);
  for(;;){
    const p=await io.read(TIMEOUT);
    if(!p.length)throw new Error(ODD);
    line=B.cat(line,p);
    if(p[p.length-1]===0x0A)break;
    if(line.length>limit)throw new Error(ODD);
  }
  if(line.length>limit)throw new Error(ODD);
  return line;
}
async function ask(io,cmd,payload,want){
  await io.write(encode('#',cmd,payload));
  const r=decode(await readLine(io),cmd);
  if(r.length!==want)throw new Error(ODD);
  return r;
}
/* a longer answer comes as a run of lines, a few bytes in each */
async function bulk(io,cmd,size){
  const out=new Uint8Array(size);let got=0;
  while(got<size){
    const r=decode(await readLine(io),cmd);
    if(got+r.length>size)throw new Error(ODD);
    out.set(r,got);got+=r.length;
  }
  return out;
}

/* ---- one dive: the 36-byte header followed by 4-byte samples */
function parse(data,extra){
  if(data.length<HEADER)throw new Error('A dive on the computer could not be read.');
  const kind=data[2];
  const mode=kind===SCUBA?'oc-rec':kind===GAUGE?'gauge':kind===FREE?'free':null;
  if(!mode)throw new Error('The dive computer logged a kind of dive Slate does not know.');
  const surface=B.u16le(data,4)&0x1FFF;                       /* millibar */
  const metres=mbar=>Math.max(0,Math.round((mbar-surface)*100/PA_PER_M*100)/100);
  const start=B.stamp(B.u16le(data,6),data[9],data[8],data[11],data[10]);
  if(!start)throw new Error('A dive on the computer has a date that makes no sense.');
  /* scuba and gauge dives are timed in minutes, freedives in seconds */
  const length=B.u16le(data,12);
  const dive={
    fp:B.hex(data.subarray(FP_AT,FP_AT+FP_LEN)),
    start,
    duration:kind===FREE?length:length*60,
    maxDepth:metres(B.u16le(data,22)),
    mode,
    surfP:surface/1000,
    samples:[]
  };
  if(kind===SCUBA)dive.gases=[{o2:data[3],he:0}];
  const step=data[26];
  let t=0,coldest=null;
  for(let o=HEADER;o+SAMPLE<=data.length;o+=SAMPLE){
    /* unused room at the end of the log is filled with FF */
    if(data[o]===255&&data[o+1]===255&&data[o+2]===255&&data[o+3]===255)continue;
    t+=step;
    const temp=B.u16le(data,o)/10;
    if(coldest===null||temp<coldest)coldest=temp;
    dive.samples.push({t,d:metres(B.u16le(data,o+2)),temp});
  }
  if(coldest!==null)dive.tMin=coldest;
  if(extra){if(extra.serial)dive.serial=extra.serial;if(extra.fw)dive.fw=extra.fw}
  return dive;
}

async function download(io,ctx){
  io.purge();
  const fw=String((await ask(io,CMD.firmware,[0],1))[0]&0x3F);
  const mac=await ask(io,CMD.mac,[0],6);
  const serial=String(B.u32le(mac,0));
  ctx.log('Cosmiq firmware '+fw+', address '+B.hex(mac));

  const total=(await ask(io,CMD.count,[0],1))[0];
  ctx.log(total+' dives on the computer');

  /* first pass: headers, newest first, until one that Slate already has */
  const headers=[];
  for(let n=1;n<=total;n++){
    if(ctx.cancelled())return;
    ctx.progress('Reading the logbook: dive '+n+' of '+total+'…');
    const size=(await ask(io,CMD.header,[n],1))[0];
    if(size!==HEADER)throw new Error(ODD);
    const h=await bulk(io,CMD.headerData,HEADER);
    if(ctx.known(B.hex(h.subarray(FP_AT,FP_AT+FP_LEN))))break;
    headers.push(h);
  }

  /* second pass: the profiles */
  for(let i=0;i<headers.length;i++){
    if(ctx.cancelled())return;
    ctx.progress('Downloading dive '+(i+1)+' of '+headers.length+'…');
    const size=B.u16be(await ask(io,CMD.profile,[i+1],2),0);
    const profile=await bulk(io,CMD.profileData,size);
    ctx.dive(parse(B.cat(headers[i],profile),{serial,fw}));
  }
}

DC.register({
  id:'deepblu',
  brand:'Deepblu',
  models:['Cosmiq+'],
  match(dev){return /^cosmiq$/i.test(dev.name)?'Cosmiq+':null},
  download
});
if(typeof module!=='undefined')module.exports={encode,decode,parse,download,CMD,HEADER};
})(typeof window!=='undefined'?window:globalThis);
