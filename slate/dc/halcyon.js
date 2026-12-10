/* Halcyon Symbios (the HUD and the Handset).

   A command is one packet: a command byte, then, if there is a payload, the payload and its CRC-8. The answer repeats the
   command with the top bit set, says yes (ACK) or no (NAK plus a reason), carries its payload, and ends with a CRC-8.
   Long things (the logbook, a dive) are announced with their length and then sent in numbered blocks, each of which is
   acknowledged; a damaged block is asked for again. The logbook is a list of 32-byte entries, oldest first, each giving the
   dive's number and its fingerprint. A dive is a stream of small typed records. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B;

const ACK=0x06,NAK=0x15,REPLY=0x80;
const STATUS=0x01,LOGBOOK=0x04,DIVELOG=0x05,LOGBOOK_BLOCK=0x08,DIVELOG_BLOCK=0x09;
const NO_FILE=5;
const ENTRY=32,NUMBER_AT=16,FP_AT=20,FP_LEN=4;
const RETRIES=3,TIMEOUT=3000;
const MODELS={1:'Halcyon Symbios HUD',7:'Halcyon Symbios Handset'};

/* CRC-8, polynomial 0x07, starting from zero (core.js has no 8-bit CRC) */
function crc8(a){
  let c=0;
  for(const x of a){c^=x;for(let i=0;i<8;i++)c=c&0x80?((c<<1)^0x07)&255:(c<<1)&255}
  return c;
}
function bad(text){const e=new Error(text||'The dive computer sent something unexpected.');e.protocol=true;return e}

function frame(cmd,data){
  if(!data||!data.length)return Uint8Array.of(cmd);
  const p=new Uint8Array(data.length+2);
  p[0]=cmd;p.set(data,1);p[p.length-1]=crc8(data);
  return p;
}
/* checks an answer and returns its payload; a refusal is thrown with the computer's reason in .code */
function unframe(p,cmd,max){
  if(p.length<3)throw bad();
  if(p[p.length-1]!==crc8(p.subarray(1,p.length-1)))throw bad('The dive computer\'s answer was garbled. Please try again.');
  if(p[0]!==(cmd|REPLY))throw bad();
  if(p[1]===NAK){
    if(p.length!==4)throw bad();
    const e=bad('The dive computer refused the request.');e.code=p[2];throw e;
  }
  if(p[1]!==ACK)throw bad();
  if(p.length-3>max)throw bad();
  return p.slice(2,p.length-1);
}
async function ask(io,cmd,data,max){
  await io.write(frame(cmd,data));
  return unframe(await io.read(TIMEOUT),cmd,max);
}

/* fetches the logbook or one dive: announce, then block after block */
async function fetch(io,ctx,request,data,block){
  const first=await ask(io,request,data,4);
  if(first.length!==4)throw bad();
  const length=B.u32le(first,0);
  const parts=[];let got=0,expect=1;
  await io.write(frame(block));
  for(;;){
    let p=null;
    for(let tries=0;;tries++){
      try{p=unframe(await io.read(TIMEOUT),block,202);break}
      catch(e){
        /* only a damaged block is worth asking for again; a silent link is not */
        if(!e.protocol||tries>=RETRIES)throw e;
        ctx.log('A block arrived damaged; asking for it again.');
        await io.write(frame(NAK));
      }
    }
    if(p.length<2)throw bad();
    const id=B.u16le(p,0);
    if((id&0x7FFF)!==expect)throw bad();
    parts.push(p.subarray(2));got+=p.length-2;
    expect=(expect+1)&0x7FFF;
    await io.write(frame(ACK));
    /* the top bit marks the last block */
    if(id&0x8000)break;
  }
  if(got!==length)throw bad();
  return B.cat(...parts);
}

/* ---- the log format */

/* how long each kind of record must be, by its type */
const SIZES=[4,64,4,4,4,4,12,68,12,8,16,4,16,12,4,4,4,8,8,6,4,8];
const EPOCH=1609459200; /* the computer counts seconds from the start of 2021 */
const NO_ID=-1;
const local=ms=>{const d=new Date(ms);return isNaN(d)?null:B.stamp(d.getFullYear(),d.getMonth()+1,d.getDate(),d.getHours(),d.getMinutes())};

function parse(data,fp){
  const damaged=()=>bad('This dive\'s data is damaged.');
  let version=0,began=null,ended=null,surface=0,zone=0,mode=null,atm=null,gf=null,serial=null,fw=null;
  let step=0,t=0,timed=false,deep=false,max=0,cur=null;
  const gases=[],tanks=[],samples=[];
  let slotted=false,lastSlot=null,lastTank=null,tank=-1,lastGas=-1;
  const switched=k=>{if(k!==lastGas){cur.gas=k;lastGas=k}};
  /* a pressure reading from a transmitter: finds or adds its tank, and notes the pressure on the sample if it is the first */
  const reading=(id,oxygen,p)=>{
    const key=id+(oxygen?'o':'');
    if(key!==lastTank){
      let k=tanks.findIndex(x=>x.key===key);
      if(k<0){if(tanks.length>=10)throw damaged();k=tanks.push({key,p0:p,p1:p})-1}
      lastTank=key;tank=k;
    }
    tanks[tank].p1=p;
    if(tank===0)cur.p=p/10;
  };
  let o=0;
  while(o+2<=data.length){
    let type=data[o];const len=data[o+1];
    if(len<2||o+len>data.length)throw damaged();
    /* some firmware wrote the newer gradient factor record with the older record's size */
    if(type===0x15&&len===SIZES[0x13])type=0x13;
    if(type<SIZES.length&&len!==SIZES[type])throw damaged();
    const config=type===0x0F||type===0x01||type===0x0C;
    /* a new moment starts with the first record that is not configuration, and after that with every depth */
    if(!timed&&!config||deep&&type===0x03){
      t+=step;cur={t};samples.push(cur);timed=true;
    }
    switch(type){
    case 0x0F:version=B.u16be(data,o+2);break;
    case 0x01:
      fw=data[o+5]+'.'+data[o+6]+'.'+data[o+7];
      step=data[o+10];
      mode=data[o+13];
      zone=data[o+14]<<24>>24;
      atm=B.u16le(data,o+16);
      surface=B.u16le(data,o+22)*60;
      began=B.u32le(data,o+24);
      serial=String(B.u32le(data,o+28));
      break;
    case 0x02:{
      /* a switch to a gas given only by its mix */
      const o2=data[o+2],he=data[o+3];
      let k=gases.findIndex(g=>g.id===NO_ID&&g.o2===o2&&g.he===he);
      if(k<0){if(gases.length>=10)throw damaged();k=gases.push({id:NO_ID,o2,he})-1}
      switched(k);
      break}
    case 0x03:{
      const d=B.u16le(data,o+2);
      if(d>max)max=d;
      cur.d=d/100;deep=true;
      break}
    case 0x04:cur.temp=B.u16le(data,o+2)/10;break;
    case 0x06:{
      /* a transmitter reading that also says which configured gas is being breathed */
      const slot=data[o+2];
      if(slotted&&slot!==lastSlot){
        const k=gases.findIndex(g=>g.id===slot);
        if(k<0)throw damaged();
        switched(k);lastSlot=slot;
      }
      reading(B.u16le(data,o+8),false,B.u16le(data,o+6));
      break}
    case 0x0A:cur.deco=data[o+3]!==0;break;
    case 0x0B:if(!gf)gf=[data[o+2],data[o+3]];break;
    case 0x0C:ended=B.u32le(data,o+8);break;
    case 0x0D:reading(B.u16le(data,o+10),true,B.u16le(data,o+8));break;
    case 0x11:{
      /* a configured gas: listed the first time its slot is seen, a switch when the slot comes up again */
      const slot=data[o+2],o2=data[o+3],he=data[o+4];
      if(!o2&&!he)break;
      const k=gases.findIndex(g=>g.id===slot);
      if(k<0){if(gases.length>=10)throw damaged();gases.push({id:slot,o2,he});slotted=true}
      else{if(gases[k].o2!==o2||gases[k].he!==he)throw damaged();switched(k)}
      break}
    case 0x12:reading(0x10000|data[o+2],false,Math.floor(B.u16le(data,o+6)/10));break;
    }
    o+=len;
  }
  if(began==null)throw damaged();
  /* newer logs carry the clock's offset from UTC; older ones are read in the phone's own time zone */
  const start=version>=0x0109?B.stampUnix(began+EPOCH+zone*3600):local((began+EPOCH)*1000);
  let duration=t;
  if(ended!=null)duration=Math.max(0,((ended-began)>>>0)-surface);
  const kept=samples.filter(s=>s.d!==undefined);
  let decoSec=0,prev=0;
  for(const s of kept){if(s.deco)decoSec+=s.t-prev;prev=s.t}
  const d={fp,start,duration,maxDepth:max/100,samples:kept,serial,fw};
  const temps=kept.filter(s=>s.temp!==undefined).map(s=>s.temp);
  if(temps.length)d.tMin=Math.min(...temps);
  if(mode===0||mode===3)d.mode='oc-rec';
  else if(mode===1||mode===2)d.mode='ccr';
  else if(mode===4)d.mode='gauge';
  else throw damaged();
  if(atm!=null)d.surfP=atm/1000;
  if(gf)d.gf=gf;
  if(gases.length)d.gases=gases.map(g=>({o2:g.o2,he:g.he}));
  if(tanks.length)d.tanks=tanks.map(x=>({p0:x.p0/10,p1:x.p1/10}));
  if(kept.some(s=>'deco' in s))d.decoSec=decoSec;
  return d;
}

/* ---- the download */

async function download(io,ctx){
  io.purge();
  ctx.progress('Connecting…');
  const info=await ask(io,STATUS,null,36);
  if(info.length<20)throw bad();
  ctx.log('Model '+info[5]+', serial '+B.u32le(info,0)+', firmware '+info[16]+'.'+info[17]+'.'+info[18]);

  ctx.progress('Reading the logbook…');
  let book;
  try{book=await fetch(io,ctx,LOGBOOK,null,LOGBOOK_BLOCK)}
  catch(e){
    /* a computer that has never been dived has no logbook to send */
    if(e.code===NO_FILE){ctx.log('The dive computer has no logbook yet.');return}
    throw e;
  }
  /* the newest entries are at the end; stop at the first one Slate already has */
  const todo=[];
  for(let o=book.length-ENTRY;o>=0;o-=ENTRY){
    const fp=B.hex(book.subarray(o+FP_AT,o+FP_AT+FP_LEN));
    if(ctx.known(fp))break;
    todo.push({fp,number:book.subarray(o+NUMBER_AT,o+NUMBER_AT+2)});
  }
  for(let i=0;i<todo.length;i++){
    if(ctx.cancelled())return;
    ctx.progress('Downloading dive '+(i+1)+' of '+todo.length+'…');
    let data;
    try{data=await fetch(io,ctx,DIVELOG,todo[i].number,DIVELOG_BLOCK)}
    catch(e){
      if(e.code===NO_FILE){ctx.log('Dive '+B.u16le(todo[i].number,0)+' is listed but no longer stored.');continue}
      throw e;
    }
    ctx.dive(parse(data,todo[i].fp));
  }
}

/* The name is 'H01…' or 'H07…', or else ten or more digits with the model as the fifth and sixth. */
function match(dev){
  const name=String(dev.name||'');
  for(const m of [1,7]){
    const code='0'+m;
    if(name.slice(0,3).toUpperCase()==='H'+code)return MODELS[m];
    if(/^\d{10,}$/.test(name)&&name.slice(4,6)===code)return MODELS[m];
  }
  return null;
}

DC.register({
  id:'halcyon',
  brand:'Halcyon',
  models:['Symbios HUD','Symbios Handset'],
  match,
  download
});
if(typeof module!=='undefined')module.exports={match,download,parse,frame,unframe,crc8};
})(typeof window!=='undefined'?window:globalThis);
