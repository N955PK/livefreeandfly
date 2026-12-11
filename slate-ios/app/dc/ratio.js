/* Ratio (formerly DiveSystem) iDive 2, iX3M 2, iX3M 2 GPS, iX3M 2021 GPS, and ATOM over Bluetooth LE.

   The link is a plain serial line carried in Bluetooth packets. Every message, in either direction, is
     0x55, length, payload (length bytes), CRC-16/CCITT of all that (high byte first)
   A command's payload starts with its command byte. The answer's payload repeats that byte, then carries the data, and ends
   with 0x06 (accepted); a refusal is the command byte, an error code, and 0x15.

   A dive is one 54-byte logbook entry followed by its samples, fetched one request at a time (three samples per request on
   firmware 4 and later, where a sample is 64 bytes instead of 54). Asking for an entry selects that dive, and the sample
   requests that follow are numbered from 1 within it. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B,C=DC.C;

const START=0x55,ACK=0x06,NAK=0x15;
const CMD_ID=0x11,CMD_RANGE=0x78,CMD_ENTRY=0x79,CMD_SAMPLE=0x7A;
const ID_SIZE=26,RANGE_SIZE=4,ENTRY_SIZE=54,SAMPLE_OLD=54,SAMPLE_NEW=64;
const ERR_NO_DIVES=0x58,ERR_UNREADABLE=0x5F,ERR_BUSY=0x60;
const ATTEMPTS=10,TIMEOUT=1000;
const EPOCH_2008=1199145600;   /* the computer counts seconds from the start of 2008 */
const MAX_GASES=8,MAX_TANKS=10;

/* model numbers as the computer reports them; only the ones sold with Bluetooth LE */
const MODELS={
  0x60:'iX3M 2021 GPS Fancy',0x61:'iX3M 2021 GPS Easy',0x62:'iX3M 2021 GPS Pro',0x63:'iX3M 2021 GPS Deep',
  0x64:'iX3M 2021 GPS Tech+',0x65:'iX3M 2021 GPS Reb',
  0x80:'iDive 2 Free',0x81:'iDive 2 Fancy',0x82:'iDive 2 Easy',0x83:'iDive 2 Pro',0x84:'iDive 2 Deep',0x85:'iDive 2 Tech',
  0x86:'iDive 2 Reb',
  0x90:'iX3M 2 GPS Gauge',0x91:'iX3M 2 GPS Easy',0x92:'iX3M 2 GPS Pro',0x93:'iX3M 2 GPS Deep',0x94:'iX3M 2 GPS Tech',
  0x95:'iX3M 2 GPS Reb',0x96:'ATOM',
  0x100:'iX3M 2 Gauge',0x101:'iX3M 2 Easy',0x102:'iX3M 2 Pro',0x103:'iX3M 2 Deep',0x104:'iX3M 2 Tech+'
};

/* The offsets from UTC the computer can be set to, in minutes, in the order of its own list. A logbook entry stores twice the
   position in this list. */
const ZONES=[-720,-660,-600,-570,-540,-480,-420,-360,-300,-270,-240,-210,-180,-120,-60,0,60,120,180,210,240,270,300,330,345,
  360,390,420,480,525,540,570,585,600,630,660,690,720,765,780,825,840];

/* The advertised name is all there is to go on: 'DS', 'IX5M', or 'RATIO-' followed by nothing but digits. It does not say which
   model, so the name given here is general and the exact model is read from the computer once connected. */
function match(dev){
  return /^(DS|IX5M|RATIO-)[0-9]*$/i.test(String(dev&&dev.name||''))?'Ratio iX3M 2 / iDive 2':null;
}

function frame(payload){
  const body=B.cat([START,payload.length],payload),crc=C.crc16ccitt(body,0xFFFF,0);
  return B.cat(body,[crc>>8,crc&255]);
}
const garbled=text=>{const e=new Error(text||'The dive computer sent something unexpected.');e.garbled=true;return e};

/* one message in: skips anything before the start byte, checks the checksum, and returns the payload */
async function readFrame(io){
  let b;
  do{b=(await io.readBytes(1,TIMEOUT))[0]}while(b!==START);
  const len=(await io.readBytes(1,TIMEOUT))[0];
  if(len<2)throw garbled();
  const rest=await io.readBytes(len+2,TIMEOUT);
  const crc=C.crc16ccitt(B.cat([START,len],rest.subarray(0,len)),0xFFFF,0);
  if(crc!==B.u16be(rest,len))throw garbled('The data from the dive computer was damaged on the way.');
  return rest.subarray(0,len);
}

/* one command and its answer of `size` data bytes */
async function once(io,cmd,size){
  await io.send(frame(Uint8Array.from(cmd)),244);
  const p=await readFrame(io);
  if(p[0]!==cmd[0])throw garbled();
  const kind=p[p.length-1];
  if(kind!==ACK&&kind!==NAK)throw garbled();
  if(p.length!==(kind===ACK?size:1)+2)throw garbled();
  if(kind===NAK){
    const e=garbled(p[1]===ERR_BUSY?'The dive computer is busy. Try again in a moment.':'The dive computer refused the request.');
    e.code=p[1];throw e;
  }
  return p.slice(1,1+size);
}

/* the same, asked again when the answer is damaged, late, or the computer says it is busy */
async function ask(io,ctx,cmd,size){
  for(let n=1;;n++){
    try{return await once(io,cmd,size)}
    catch(e){
      if(!(e.garbled||e.timeout))throw e;
      if(e.code&&e.code!==ERR_BUSY)throw e;
      if(n>=ATTEMPTS)throw e;
      ctx.log('Request 0x'+cmd[0].toString(16)+' failed (attempt '+n+'): '+e.message);
      await io.sleep(100);
      io.purge();
    }
  }
}

const fwMajor=fw=>Math.floor(fw/10000000);
const fwText=fw=>fwMajor(fw)+'.'+Math.floor(fw/100000)%100+'.'+Math.floor(fw/1000)%100;

/* a dive from its logbook entry and samples, as downloaded. model is the number the computer reports. */
function parse(data,info){
  info=info||{};
  if(data.length<ENTRY_SIZE)throw new Error('A dive from the computer was incomplete.');
  const count=B.u16le(data,1),fw=B.u32le(data,42),recent=fwMajor(fw)>=4;
  /* Firmware 4 hands out 64-byte samples even for dives recorded before the update, so the length decides for those. */
  const step=recent||data.length===ENTRY_SIZE+count*SAMPLE_NEW?SAMPLE_NEW:SAMPLE_OLD;

  let start;
  const ticks=B.u32le(data,7)+EPOCH_2008;
  if(recent){
    /* the clock is UTC and the entry says which zone the computer was set to */
    const z=data[48];
    if(z%2||z/2>=ZONES.length)throw new Error('A dive from the computer has a time that makes no sense.');
    start=B.stampUnix(ticks+ZONES[z/2]*60);
  }else{
    /* older firmware has no zone: the clock is UTC and this device's own zone is the best guess */
    const d=new Date(ticks*1000);
    start=B.stamp(d.getFullYear(),d.getMonth()+1,d.getDate(),d.getHours(),d.getMinutes());
  }
  if(!start)throw new Error('A dive from the computer has a time that makes no sense.');

  const gases=[],tanks=[],tankIds=[],samples=[];
  let time=0,maxDepth=0,tMin=null,mode=null,algo=null,gf=null,decoSec=0;
  let o2Was=-1,heWas=-1,tankWas=-1,tankAt=-1;
  for(let o=ENTRY_SIZE;o+step<=data.length;o+=step){
    const kind=B.u16le(data,o+52);
    if(kind===1)continue;                       /* a position fix, not a sample */
    const t=B.u32le(data,o+2);
    if(t<=time&&time!==0)throw new Error('A dive from the computer has samples out of order.');
    const s={t,d:B.u16le(data,o+6)/10,temp:B.i16le(data,o+8)/10};
    if(s.d>maxDepth)maxDepth=s.d;
    if(tMin===null||s.temp<tMin)tMin=s.temp;
    if(mode===null)mode=data[o+18];
    if(algo===null){algo=data[o+14];gf=[data[o+16],data[o+15]]}

    const o2=data[o+10],he=data[o+11];
    if(o2!==o2Was||he!==heWas){
      let i=gases.findIndex(g=>g.o2===o2&&g.he===he);
      if(i<0){
        if(gases.length>=MAX_GASES)throw new Error('A dive from the computer has more gases than expected.');
        i=gases.push({o2,he})-1;
      }
      if(samples.length)s.gas=i;                /* the first sample is on the first gas by definition */
      o2Was=o2;heWas=he;
    }

    s.deco=B.u16le(data,o+21)>0;                /* depth of the next required stop; zero when there is none */
    if(s.deco)decoSec+=t-time;

    if(step===SAMPLE_NEW){
      const id=data[o+47]&0x0F,flags=data[o+47]&0xF0;
      let p=data[o+49];
      if((kind&0x8000)&&(kind&0x20))p|=0x100;   /* the ninth bit of the pressure travels in another field */
      if(flags&0x20)p*=2;                       /* a 300 bar transmitter counts in steps of two */
      if(!(flags&0xC0)){                        /* 0x80: no transmitter paired; 0x40: its signal is lost */
        if(id!==tankWas){tankWas=id;tankAt=tankIds.indexOf(id);if(tankAt<0)tankAt=tanks.length}
        if(tankAt>=tanks.length&&p!==0){
          if(tankAt>=MAX_TANKS)throw new Error('A dive from the computer has more tanks than expected.');
          tankIds.push(id);tanks.push({p0:p,p1:p});
        }
        if(tankAt<tanks.length){tanks[tankAt].p1=p;if(tankAt===0)s.p=p}
      }
    }
    time=t;samples.push(s);
  }

  const dive={fp:B.hex(data.subarray(7,11)),start,duration:time,maxDepth,
    water:data[34]===0?'salt':'fresh',surfP:B.u16le(data,11)/10000,samples};
  if(tMin!==null)dive.tMin=tMin;
  /* open circuit with helium or a second gas is taken to be a technical dive; a semi-closed rebreather is filed with the closed */
  dive.mode=mode===3?'gauge':mode===4?'free':mode===1||mode===2?'ccr':gases.length>1||gases.some(g=>g.he>0)?'oc-tec':'oc-rec';
  if(gases.length&&mode!==3&&mode!==4)dive.gases=gases;
  if(tanks.length)dive.tanks=tanks;
  /* gradient factors only mean something under the Buhlmann model, and the numbering of the models changed with the 2021 range */
  const m=info.model,second=m>=0x60&&m<0x1000;
  if(gf&&mode!==3&&mode!==4&&(second?algo<=2:algo===0||algo===2)&&gf[1]>0)dive.gf=gf;
  if(mode!==3&&mode!==4)dive.decoSec=decoSec;
  if(info.serial)dive.serial=info.serial;
  dive.fw=fwText(info.fw||fw);
  return dive;
}

async function download(io,ctx){
  await io.sleep(300);
  io.purge();

  ctx.progress('Connecting to the dive computer…');
  const id=await ask(io,ctx,[CMD_ID,0xED],ID_SIZE);
  const info={model:B.u16le(id,0),fw:B.u32le(id,2),serial:String(B.u32le(id,6))};
  const recent=fwMajor(info.fw)>=4;
  if(ctx.setModel&&MODELS[info.model])ctx.setModel(MODELS[info.model]);
  ctx.log('Ratio '+(MODELS[info.model]||'model 0x'+info.model.toString(16))+', serial '+info.serial+', firmware '+fwText(info.fw)+
    '/'+info.fw%1000);
  const step=recent?SAMPLE_NEW:SAMPLE_OLD,batch=recent?3:1;

  let range;
  try{range=await ask(io,ctx,[CMD_RANGE,0x8D],RANGE_SIZE)}
  catch(e){if(e.code===ERR_NO_DIVES){ctx.log('The logbook is empty.');return}throw e}
  const first=B.u16le(range,0),last=B.u16le(range,2);
  if(first>last)throw new Error('The dive computer sent something unexpected.');
  const total=last-first+1;
  ctx.log('Dives '+first+' to '+last);

  for(let i=0;i<total;i++){
    if(ctx.cancelled())return;
    const number=last-i;
    ctx.progress('Downloading dive '+(i+1)+' of '+total+'…');
    let entry;
    try{entry=await ask(io,ctx,[CMD_ENTRY,number&255,number>>8],ENTRY_SIZE)}
    catch(e){if(e.code===ERR_UNREADABLE){ctx.log('Dive '+number+' cannot be read; skipped.');continue}throw e}
    if(ctx.known(B.hex(entry.subarray(7,11))))return;

    const count=B.u16le(entry,1),parts=[entry];
    for(let j=0;j<count;j+=batch){
      if(ctx.cancelled())return;
      const n=j+1,got=await ask(io,ctx,[CMD_SAMPLE,n&255,n>>8],step*batch);
      /* the last request of a dive is padded out with leftovers when the count is not a multiple of three */
      parts.push(got.subarray(0,step*Math.min(batch,count-j)));
    }
    ctx.dive(parse(B.cat(...parts),info));
  }
}

DC.register({
  id:'ratio',
  brand:'Ratio',
  models:['iDive 2','iX3M 2','iX3M 2 GPS','iX3M 2021 GPS','ATOM'],
  match,
  download
});
if(typeof module!=='undefined')module.exports={match,frame,parse,download,MODELS,ZONES,EPOCH_2008};
})(typeof window!=='undefined'?window:globalThis);
