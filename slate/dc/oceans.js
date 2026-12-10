/* Oceans S1.

   Commands and short answers are lines of text: 'version' is answered 'version>ok 1.1 42a7e564'. When the answer is longer
   (the list of dives, or one dive), the computer says '>xmr' and sends it as a file by the XMODEM-CRC method: we send 'C' to
   begin, the computer sends numbered blocks of 512 bytes, each with a check value, we acknowledge each one, and it finishes
   with an end mark.

   The files are text too. The list names each dive with its number, mode, oxygen percentage, and start time; a dive adds
   one line per sample: depth in centimetres, temperature, and a number whose bits are events. The start time identifies the
   dive. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B,C=DC.C;

const SOH=0x01,EOT=0x04,ACK=0x06,START=0x43;
const BLOCK=512,WHOLE=3+BLOCK+2;
const TIMEOUT=4000;
const SCUBA=0,APNEA=1;
const DECO_STOP=0x20;
const ODD='The dive computer sent something unexpected.';

/* ---- the link */
async function block(io,seq){
  let p=await io.read(TIMEOUT);
  if(!p.length)throw new Error(ODD);
  if(p[0]===EOT)return null;
  if(p.length<3||p[0]!==SOH||p[1]!==seq||p[1]+p[2]!==0xFF)throw new Error(ODD);
  /* a block always starts a packet, and takes several */
  while(p.length<WHOLE)p=B.cat(p,await io.read(TIMEOUT));
  if(p.length>WHOLE)throw new Error(ODD);
  const data=p.subarray(3,3+BLOCK);
  if(B.u16be(p,3+BLOCK)!==C.crc16ccitt(data,0,0))throw new Error('The dive computer\'s answer was garbled. Please try again.');
  return data;
}
async function file(io){
  await io.write([START]);
  const parts=[];
  for(let seq=1;;seq=(seq+1)&255){
    const data=await block(io,seq);
    await io.write([ACK]);
    if(!data)break;
    parts.push(data);
  }
  return String.fromCharCode(...B.cat(...parts));
}
/* sends one command; gives back the text after '>ok', or the file that follows '>xmr' */
async function command(io,line){
  const name=line.split(' ')[0];
  await io.write(B.bytes(line+'\n'));
  const reply=String.fromCharCode(...await io.read(TIMEOUT)).replace(/[\r\n]+$/,'');
  if(!reply.startsWith(name))throw new Error(ODD);
  const rest=reply.slice(name.length);
  if(rest.startsWith('>ok'))return{text:rest.slice(3).replace(/^ +/,'')};
  if(rest.startsWith('>xmr'))return{file:await file(io)};
  throw new Error(ODD);
}

/* ---- the text */
/* the lines of a file, without indentation, empty lines, or the padding at the end of the last block */
const lines=text=>String(text).split(/[\r\n]/).map(l=>l.replace(/^ +/,'')).filter(l=>l.length);
function diveLine(l){
  const m=/^dive (\d+),(\d+),(\d+),(-?\d+)/.exec(l);
  if(!m)throw new Error(ODD);
  return{number:+m[1],kind:+m[2],o2:+m[3],time:+m[4]};
}
/* 8 bytes, high byte first */
function fingerprint(time){
  const t=BigInt.asUintN(64,BigInt(time));
  return t.toString(16).padStart(16,'0');
}
/* the dives in the list that are complete, newest first */
function list(text){
  const out=[];let open=null;
  for(const l of lines(text)){
    if(l.startsWith('divelog')||l.startsWith('endlog')||l.startsWith('continue'))continue;
    if(l.startsWith('dive'))open=diveLine(l);
    else if(l.startsWith('enddive')){if(open)out.push(open);open=null}
  }
  /* highest number first; a stable sort that keeps the later of two equal numbers in front */
  return out.reverse().sort((a,b)=>b.number-a.number);
}
function parse(text,extra){
  let step=10,head=null,max=0,length=0,t=0,coldest=null,deco=0;
  const samples=[];
  for(const l of lines(text)){
    let m;
    if(l.startsWith('divelog')){
      m=/^divelog v1,(\d+)s\/sample/.exec(l);
      if(!m||!+m[1])throw new Error('A dive on the computer could not be read.');
      step=+m[1];
    }else if(l.startsWith('dive'))head=diveLine(l);
    else if(l.startsWith('continue')){
      /* the diver surfaced and went down again: so many seconds at the surface, then a sample at the depth given */
      m=/^continue (\d+),(\d+)/.exec(l);
      if(!m)throw new Error('A dive on the computer could not be read.');
      for(let i=Math.floor(+m[2]/step);i>0;i--){t+=step;samples.push({t,d:0})}
      t+=step;samples.push({t,d:+m[1]/100});
    }else if(l.startsWith('enddive')){
      m=/^enddive (\d+),(\d+)/.exec(l);
      if(!m)throw new Error('A dive on the computer could not be read.');
      max=+m[1];length=+m[2];
    }else if(l.startsWith('endlog'))continue;
    else{
      m=/^(\d+),(-?\d+),(\d+)/.exec(l);
      if(!m)throw new Error('A dive on the computer could not be read.');
      t+=step;
      const temp=+m[2],s={t,d:+m[1]/100,temp};
      if(coldest===null||temp<coldest)coldest=temp;
      if(+m[3]&DECO_STOP){s.deco=true;deco+=step}
      samples.push(s);
    }
  }
  if(!head)throw new Error('A dive on the computer could not be read.');
  const mode=head.kind===SCUBA?'oc-rec':head.kind===APNEA?'free':null;
  if(!mode)throw new Error('The dive computer logged a kind of dive Slate does not know.');
  const start=B.stampUnix(head.time);
  if(!start)throw new Error('A dive on the computer has a date that makes no sense.');
  const dive={fp:fingerprint(head.time),start,duration:length,maxDepth:max/100,mode,decoSec:deco,samples};
  if(coldest!==null)dive.tMin=coldest;
  if(head.kind===SCUBA)dive.gases=[{o2:head.o2,he:0}];
  if(extra&&extra.fw)dive.fw=extra.fw;
  return dive;
}

async function download(io,ctx){
  io.purge();
  const version=(await command(io,'version')).text;
  const v=/^(\d+)\.(\d+) +[0-9a-fA-F]+/.exec(version||'');
  if(!v)throw new Error(ODD);
  const fw=+v[1]+'.'+ +v[2];
  ctx.log('Oceans S1 firmware '+version);

  ctx.progress('Reading the logbook…');
  const all=list((await command(io,'dllist')).file||'');
  ctx.log(all.length+' dives on the computer');
  const wanted=[];
  for(const d of all){if(ctx.known(fingerprint(d.time)))break;wanted.push(d)}

  for(let i=0;i<wanted.length;i++){
    if(ctx.cancelled())return;
    ctx.progress('Downloading dive '+(i+1)+' of '+wanted.length+'…');
    const d=wanted[i];
    const r=await command(io,'dlget '+d.number+' '+(d.number+1));
    if(r.file==null)throw new Error(ODD);
    ctx.dive(parse(r.file,{fw}));
  }
}

DC.register({
  id:'oceans',
  brand:'Oceans',
  models:['S1'],
  /* any name that begins with S1, in either case, as the reference has it */
  match(dev){return /^s1/i.test(dev.name)?'S1':null},
  download
});
if(typeof module!=='undefined')module.exports={parse,list,fingerprint,download,BLOCK};
})(typeof window!=='undefined'?window:globalThis);
