/* McLean Extreme.

   The link is treated as a serial line: a message can span several Bluetooth packets and is cut into packets of at most 244
   bytes on the way out. A message is a start byte (7E), a zero, the payload length (4 bytes, low byte first), a command, the
   payload, a 16-bit check value (high byte first), and two zeros.

   A dive is 45 bytes of the computer's settings as they were for that dive (gas table, set points, surface pressure, water,
   mode), 49 bytes about the dive itself, and then one 4-byte sample every ten seconds. The dive's start time, as stored,
   identifies it. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B;

const STX=0x7E;
const CMD={serial:0x91,computer:0xA0,dive:0xA3,close:0xAA,firmware:0xAD};
const CFG=0x2D,COMPUTER=CFG+0x6A,HEADER=CFG+0x31,SAMPLE=4,FP_LEN=4;
const PACKET=244,MAX_PAYLOAD=512;
const EPOCH=946684800;                       /* the computer counts seconds from the start of 2000 */
const STEP=10;                               /* seconds between samples */
const DENSITY=[1000,1020,1030];              /* kg/m³ for the three water settings */
const MODES=['oc-rec','oc-tec','ccr','gauge'];
/* the computer needs a pause before each message, and can take several seconds to begin its answer */
const timing={gap:300,settle:100,wait:1000,tries:15};
const ODD='The dive computer sent something unexpected.';

/* The check value is not a standard CRC: each byte is mixed into the high half and the value is then shifted along by a
   single bit, not eight. This is what the computer does, so it is what must be done here. */
function check(bytes,init=0){
  let c=init;
  for(const x of bytes){c^=x<<8;c=c&0x8000?((c<<1)^0x1021)&0xFFFF:(c<<1)&0xFFFF}
  return c;
}
function frame(cmd,payload){
  const p=Uint8Array.from(payload||[]),n=p.length;
  if(n>MAX_PAYLOAD)throw new Error('That is too much to send to the dive computer at once.');
  const out=new Uint8Array(n+11);
  out[0]=STX;out[2]=n&255;out[3]=n>>8&255;out[4]=n>>16&255;out[5]=n>>>24;out[6]=cmd;
  out.set(p,7);
  const c=check(out.subarray(1,n+7));
  out[n+7]=c>>8;out[n+8]=c&255;
  return out;
}
async function send(io,cmd,payload){
  await io.sleep(timing.gap);
  await io.send(frame(cmd,payload),PACKET);
}
/* one message from the computer: its payload, of at most `max` bytes, or exactly `max` when `exact` is set */
async function receive(io,cmd,max,exact){
  /* wait for the start byte, passing over anything else */
  let misses=0;
  for(;;){
    let b;
    try{b=(await io.readBytes(1,timing.wait))[0]}
    catch(e){if(e&&e.timeout&&++misses<timing.tries)continue;throw e}
    if(b===STX)break;
    misses=0;
  }
  const head=await io.readBytes(6,timing.wait);
  if(head[0]!==0)throw new Error(ODD);
  const n=B.u32le(head,1);
  if(n>max||(exact&&n!==max))throw new Error(ODD);
  if(head[5]!==cmd)throw new Error(ODD);
  const data=await io.readBytes(n,timing.wait);
  const tail=await io.readBytes(4,timing.wait);
  if(B.u16be(tail,0)!==check(data,check(head))||tail[2]||tail[3])throw new Error('The dive computer\'s answer was garbled. Please try again.');
  return data;
}
async function ask(io,cmd,max,exact){await send(io,cmd);return receive(io,cmd,max,exact)}

/* ---- one dive */
function parse(data,extra){
  if(data.length<HEADER)throw new Error('A dive on the computer could not be read.');
  const count=B.u16le(data,0x5C);
  if(data.length!==HEADER+count*SAMPLE)throw new Error('A dive on the computer could not be read.');
  const surface=B.u16le(data,0x1E);                           /* millibar */
  const density=DENSITY[data[0x23]];
  const mode=MODES[data[0x2C]];
  if(!density||!mode)throw new Error('A dive on the computer could not be read.');
  const metres=mbar=>Math.max(0,Math.round((mbar-surface)*100/(density*9.80665)*100)/100);
  const began=B.u32le(data,CFG),ended=B.u32le(data,CFG+0x0C);
  const start=B.stampUnix(began+EPOCH);
  if(!start)throw new Error('A dive on the computer has a date that makes no sense.');
  const dive={
    fp:B.hex(data.subarray(CFG,CFG+FP_LEN)),
    start,
    duration:Math.max(0,ended-began),
    maxDepth:metres(B.u16le(data,CFG+0x16)),
    avgDepth:metres(B.u16le(data,CFG+0x18)),
    tMin:data[CFG+0x10],
    mode,
    water:data[0x23]===0?'fresh':'salt',
    surfP:surface/1000,
    gases:[],
    samples:[]
  };
  /* The settings hold a table of eight gases; each sample names the one being breathed. Only the gases really used are
     listed, in the order they were first breathed. */
  const slots=[];
  let last=-1;
  for(let i=0,o=HEADER;i<count;i++,o+=SAMPLE){
    const s={t:(i+1)*STEP,d:B.u16le(data,o)/10,temp:data[o+2]};
    const slot=(data[o+3]&0x1C)>>2;
    if(slot!==last){
      let k=slots.indexOf(slot);
      if(k<0){k=slots.push(slot)-1;dive.gases.push({o2:data[1+2*slot],he:data[2+2*slot]})}
      if(last>=0)s.gas=k;
      last=slot;
    }
    dive.samples.push(s);
  }
  if(!dive.gases.length)delete dive.gases;
  if(extra){if(extra.serial)dive.serial=extra.serial;if(extra.fw)dive.fw=extra.fw}
  return dive;
}

async function download(io,ctx){
  await io.sleep(timing.settle);
  io.purge();
  let failure=null;
  try{
    const fw=String(B.u32le(await ask(io,CMD.firmware,4,true),0));
    const id=await ask(io,CMD.serial,MAX_PAYLOAD,false);
    const serial=B.ascii(id)||B.hex(id);
    ctx.log('McLean Extreme firmware '+fw+', serial '+serial);

    const computer=await ask(io,CMD.computer,COMPUTER,true);
    if(computer[0]!==0)throw new Error('This dive computer\'s software is newer than Slate understands.');
    const total=B.u16le(computer,0x19);
    ctx.log(total+' dives on the computer');

    for(let i=0;i<total;i++){
      if(ctx.cancelled())break;
      ctx.progress('Downloading dive '+(i+1)+' of '+total+'…');
      const index=total-1-i;                 /* the highest number is the newest */
      await send(io,CMD.dive,[index&255,index>>8]);
      const head=await receive(io,CMD.dive,HEADER,true);
      if(head[0]!==0)throw new Error('This dive computer\'s software is newer than Slate understands.');
      const known=ctx.known(B.hex(head.subarray(CFG,CFG+FP_LEN)));
      /* The samples follow in one or more messages. They are read even for a dive Slate already has, so the computer is
         not left in the middle of sending. */
      const size=HEADER+B.u16le(head,0x5C)*SAMPLE;
      const data=new Uint8Array(size);data.set(head);
      let got=HEADER;
      while(got<size){
        const part=await receive(io,CMD.dive,size-got,false);
        if(!part.length)throw new Error(ODD);
        data.set(part,got);got+=part.length;
      }
      if(known)break;
      ctx.dive(parse(data,{serial,fw}));
    }
  }catch(e){failure=e}
  /* tell the computer the session is over, whatever happened */
  try{await send(io,CMD.close)}catch(e){if(!failure)failure=e}
  if(failure)throw failure;
}

DC.register({
  id:'mclean',
  brand:'McLean',
  models:['Extreme'],
  match(dev){return /^mclean extreme$/i.test(dev.name)?'Extreme':null},
  download
});
if(typeof module!=='undefined')module.exports={check,frame,parse,download,timing,CMD,CFG,HEADER,COMPUTER};
})(typeof window!=='undefined'?window:globalThis);
