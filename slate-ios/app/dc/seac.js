/* Seac Tablet (the one member of the Seac Screen family that speaks Bluetooth LE).

   The link is a serial line carried in Bluetooth packets. A message starts with 0x55, then its length, a two-byte command,
   a payload, and a CRC-16; the answer echoes the command and ends its payload with a yes (ACK) or no (NAK) byte before the
   CRC. The dives live in a ring of memory: the computer gives the range of dive numbers and the address of each, and the
   memory is read by address. A dive is a run of 64-byte records, two for the header and one per sample, each with its own
   CRC, its kind, and the dive's number (which is also the fingerprint). */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B,C=DC.C;

const START=0x55,ACK=0x09,NAK=0x30;
const HWINFO=0x1833,SWINFO=0x1834;
const TABLET=0x10;
/* the Tablet and the older Screen and Action use different commands and a different stretch of memory */
const KINDS={
  tablet:{range:0x1850,address:0x1851,read:0x1852,begin:0x0A0000,end:0x400000},
  screen:{range:0x1840,address:0x1841,read:0x1842,begin:0x010000,end:0x200000}
};
const RECORD=64,HEADER=128,CHUNK=2048;
const HEAD1=0xCF,HEAD2=0xC0,SAMPLE=0xAA;
const RETRIES=4,TIMEOUT=6000,PACKET=244;

function bad(text){const e=new Error(text||'The dive computer sent something unexpected.');e.protocol=true;return e}
const crc=a=>C.crc16ccitt(a,0xFFFF,0);
const be32=v=>[v>>>24&255,v>>>16&255,v>>>8&255,v&255];

function frame(cmd,data){
  const d=data||[],n=d.length,p=new Uint8Array(n+7);
  p[0]=START;p[1]=(n+6)>>8;p[2]=(n+6)&255;p[3]=cmd>>8;p[4]=cmd&255;p.set(d,5);
  const c=crc(p.subarray(0,n+5));p[n+5]=c>>8;p[n+6]=c&255;
  return p;
}
/* reads one answer off the line and returns its payload, which must be exactly `size` bytes */
async function receive(io,cmd,size){
  let b;
  do{b=await io.readBytes(1,TIMEOUT)}while(b[0]!==START);
  const len=B.u16be(await io.readBytes(2,TIMEOUT),0);
  if(len<7||len>CHUNK+7)throw bad();
  const p=B.cat(Uint8Array.of(START,len>>8,len&255),await io.readBytes(len-2,TIMEOUT));
  if(B.u16be(p,len-1)!==crc(p.subarray(0,len-1)))throw bad('The dive computer\'s answer was garbled. Please try again.');
  if(B.u16be(p,3)!==cmd)throw bad();
  const type=p[len-2];
  if(type!==ACK&&type!==NAK)throw bad();
  if(len!==(type===ACK?size:1)+7)throw bad();
  if(type===NAK){const e=bad('The dive computer refused the request.');e.code=p[5];throw e}
  return p.slice(5,5+size);
}
/* a command and its answer; a garbled or missing answer is asked for again a few times */
async function ask(io,ctx,cmd,data,size){
  for(let tries=0;;tries++){
    try{
      await io.send(frame(cmd,data),PACKET);
      return await receive(io,cmd,size);
    }catch(e){
      if(!(e.protocol||e.timeout)||tries>=RETRIES)throw e;
      ctx.log('No good answer to command '+cmd.toString(16)+'; trying again.');
      await io.sleep(100);io.purge();
    }
  }
}

/* ---- the memory */

/* reads a stretch of memory that does not cross the end of the ring */
async function readFlat(io,ctx,kind,address,size){
  const out=new Uint8Array(size);
  for(let got=0;got<size;){
    if(ctx.cancelled())return null;
    const n=Math.min(CHUNK,size-got);
    /* the Tablet answers with just what was asked for; the others always send a full, padded block */
    const part=await ask(io,ctx,kind.read,be32(address+got).concat(be32(n)),kind===KINDS.tablet?n:CHUNK);
    out.set(part.subarray(0,n),got);got+=n;
  }
  return out;
}
/* the same, carrying on from the start of the ring when the end is reached */
async function readRing(io,ctx,kind,address,size){
  const first=Math.min(size,kind.end-address);
  const a=await readFlat(io,ctx,kind,address,first);
  if(!a||first===size)return a;
  const b=await readFlat(io,ctx,kind,kind.begin,size-first);
  return b&&B.cat(a,b);
}

/* ---- the log format */

/* a record is good if its CRC comes out even, and it is of the kind and the dive expected */
function recordOk(r,type,id){
  return r.length===RECORD&&crc(r)===0&&r[RECORD-3]===type&&B.u32le(r,0)===id;
}
function headerOk(data,id){
  return data.length>=HEADER&&recordOk(data.subarray(0,RECORD),HEAD1,id)&&recordOk(data.subarray(RECORD,HEADER),HEAD2,id);
}
/* the clock's offset from UTC in minutes, by the index the header stores */
const ZONES=[-720,-660,-600,-570,-540,-480,-420,-360,-300,-270,-240,-210,-180,-120,-60,0,60,120,180,210,240,270,300,330,345,
  360,390,420,480,525,540,570,585,600,630,660,690,720,765,780,825,840];
const MODES={1:'oc-rec',2:'gauge',3:'free'};

function parse(data,tablet){
  const damaged=()=>bad('This dive\'s data is damaged.');
  if(data.length<HEADER)throw damaged();
  const id=B.u32le(data,0);
  if(!headerOk(data,id))throw damaged();
  /* the header keeps UTC and the zone; Slate wants what the computer's clock showed */
  if(data[0x0A]>=ZONES.length)throw damaged();
  const utc=Date.UTC(2000+data[0x10],data[0x0F]-1,data[0x0E],data[0x0B],data[0x0C],data[0x0D]);
  const mode=MODES[data[0x26]];
  if(!mode)throw damaged();
  const gases=[],samples=[];
  let t=0,lastO2=-1,gf=null,decoSec=0,p0=null,p1=null;
  for(let o=HEADER;o+RECORD<=data.length;o+=RECORD){
    if(!recordOk(data.subarray(o,o+RECORD),SAMPLE,id))throw damaged();
    const stamp=B.u32le(data,o+4);
    if(stamp<t)throw damaged();
    const s={t:stamp,d:B.u16le(data,o+8)/100,temp:B.u16le(data,o+0x0A)/100,deco:B.u16le(data,o+0x0E)!==0};
    const o2=data[o+0x0C];
    if(o2!==lastO2){
      let k=gases.indexOf(o2);
      if(k<0){if(gases.length>=2)throw damaged();k=gases.push(o2)-1}
      s.gas=k;lastO2=o2;
    }
    /* only the Tablet has a tank transmitter; the value is whole bar, and zero means no reading */
    const p=B.u16le(data,o+0x14);
    if(p&&tablet){s.p=p;if(p0==null)p0=p;p1=p}
    if(!gf&&(data[o+0x3C]||data[o+0x3B]))gf=[data[o+0x3C],data[o+0x3B]];
    if(s.deco)decoSec+=stamp-t;
    t=stamp;
    samples.push(s);
  }
  const d={
    fp:B.hex(data.subarray(0,4)),
    start:B.stampUnix(utc/1000+ZONES[data[0x0A]]*60),
    duration:B.u32le(data,0x64),
    maxDepth:B.u16le(data,0x62)/100,
    avgDepth:B.u16le(data,0x72)/100,
    tMin:B.u16le(data,0x6A)/100,
    mode,
    gases:gases.map(o2=>({o2,he:0})),
    decoSec,
    samples
  };
  if(gf)d.gf=gf;
  if(p0!=null)d.tanks=[{p0,p1}];
  return d;
}

/* ---- the download */

async function download(io,ctx){
  await io.sleep(100);io.purge();
  ctx.progress('Connecting…');
  /* a single byte wakes the computer; it does not answer it */
  await io.send(Uint8Array.of(0x61),PACKET);
  const hw=await ask(io,ctx,HWINFO,null,256);
  const sw=await ask(io,ctx,SWINFO,null,256);
  const model=B.u32le(hw,4),tablet=model===TABLET;
  const kind=tablet?KINDS.tablet:KINDS.screen;
  const serial=String(B.u32le(hw,0x10)),fw=String(B.u32le(sw,tablet?0x14:0x1C));
  ctx.log('Model '+model+', serial '+serial+', firmware '+fw);

  const range=await ask(io,ctx,kind.range,null,8);
  const first=B.u32be(range,0),last=B.u32be(range,4);
  if(first>last)throw bad();
  const total=last-first+1,size=kind.end-kind.begin;
  ctx.log('Dives '+first+' to '+last);

  /* Newest first. A dive runs from its own address to where the one after it starts; for the newest, the end is worked
     out from the number of samples in its header. */
  let next=null,room=size;
  for(let i=0;i<total;i++){
    if(ctx.cancelled())return;
    const number=last-i;
    /* the fingerprint is the dive's number, so it is known before anything is read */
    if(ctx.known(B.hex(Uint8Array.from(be32(number).reverse())))){ctx.log('Dive '+number+' is already in the logbook.');return}
    ctx.progress('Downloading dive '+(i+1)+' of '+total+'…');
    const address=B.u32be(await ask(io,ctx,kind.address,be32(number),4),0);
    if(address<kind.begin||address>=kind.end)throw bad();
    if(next==null){
      const head=await readRing(io,ctx,kind,address,HEADER);
      if(!head)return;
      if(!headerOk(head,number)){
        /* without a good header the newest dive's end cannot be found: leave it out and carry on from its start */
        ctx.log('Dive '+number+' has a damaged header and was left out.');
        next=address;continue;
      }
      next=kind.begin+(address-kind.begin+HEADER+B.u32le(head,0x44)*RECORD)%size;
    }
    const length=next>address?next-address:size-(address-next);
    /* older dives than this have been overwritten */
    if(length>room){ctx.log('Dive '+number+' and older are no longer in memory.');return}
    room-=length;next=address;
    if(length<HEADER)throw bad();
    const data=await readRing(io,ctx,kind,address,length);
    if(!data)return;
    /* the space up to the next dive can be longer than the dive; the header says how much of it is real */
    let used=length;
    if(headerOk(data,number)){
      used=HEADER+B.u32le(data,0x44)*RECORD;
      if(used>length)throw bad();
    }
    const d=parse(data.subarray(0,used),tablet);
    d.serial=serial;d.fw=fw;
    ctx.dive(d);
  }
}

function match(dev){return /^tablet\d*$/i.test(String(dev.name||''))?'Seac Tablet':null}

DC.register({
  id:'seac',
  brand:'Seac',
  models:['Tablet'],
  match,
  download
});
if(typeof module!=='undefined')module.exports={match,download,parse,frame,crc,recordOk};
})(typeof window!=='undefined'?window:globalThis);
