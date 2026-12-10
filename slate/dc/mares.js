/* Mares dive computers over Bluetooth LE.

   Two generations share one command set. The older ones (Smart, Puck Pro, Quad, and their kin) have no radio of their own:
   they talk through the BlueLink Pro clip, which carries their serial line as a stream of small packets, and their log is a
   ring of raw memory read back from its newest end. The newer ones (Genius, Sirius, Quad 2, Puck 4, and so on) hand out their
   log as numbered objects: a count, then a header and a profile for each dive, newest first.

   Every command is two bytes (the command and the command xor 0xA5), optionally followed by a payload; every answer is 0xAA,
   the data, 0xEA. The computers with their own radio put a whole answer in one packet of whatever length; the BlueLink Pro and
   the Genius send a fixed number of bytes as a stream. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B,C=DC.C;

const ACK=0xAA,END=0xEA;
const CMD={version:0xC2,flash:0xB3,read:0xE7,objInit:0xBF,objEven:0xAC,objOdd:0xFE};
const NOT_STORED=0x08000020;      // the computer kept the summary of a dive but not its profile
const BIGGEST=244;                // the longest packet a computer with its own radio sends
const TIMEOUT=3000;
const tune={retries:4,pause:1000};  // the test shortens the pause

/* What the computer calls itself in its version answer -> how its log is laid out.
   kind: 'object' for the numbered-object log, 'raw' for the memory ring. ring: [first address, one past the last].
   page: how much memory is asked for at once. */
const SMALL=[0x0A000,0x40000],LARGE=[0x0A000,0x100000],AIR=[0x0E000,0x100000];
const PRODUCTS={
  'Smart':      {model:'Smart',kind:'raw',ring:SMALL,page:256,smart:true},
  'Smart Apnea':{model:'Smart Apnea',kind:'raw',ring:SMALL,page:256,smart:true},
  'Smart Air':  {model:'Smart Air',kind:'raw',ring:AIR,page:256,smart:true},
  'Puck Pro':   {model:'Puck Pro',kind:'raw',ring:SMALL,page:256},
  'Quad':       {model:'Quad',kind:'raw',ring:SMALL,page:256},
  'Quad Air':   {model:'Quad Air',kind:'raw',ring:AIR,page:256},
  'Genius':     {model:'Genius',kind:'object'},
  'Horizon':    {model:'Horizon',kind:'object'},
  'Puck Air 2': {model:'Puck Air 2',kind:'object'},
  'Sirius':     {model:'Sirius',kind:'object'},
  'Sirius L':   {model:'Sirius L',kind:'object'},
  'Quad Ci':    {model:'Quad Ci',kind:'object'},
  'Quad2':      {model:'Quad 2',kind:'object'},
  'Puck4':      {model:'Puck 4',kind:'object'},
  'Puck Lite':  {model:'Puck Lite',kind:'object'},
  'Puck':       {model:'Puck Pro EZ',kind:'object'},
  'Puck Pro U': {model:'Puck Pro Ultra',kind:'object'}
};
/* a product name this reader has never heard of is read the way the oldest of the family is */
const UNKNOWN={model:'',kind:'raw',ring:LARGE,page:4096};

/* Advertised names, longest first so that 'Sirius L' is not taken for a 'Sirius'. stream: the link is a stream of bytes
   (BlueLink Pro, Genius) instead of one answer per packet. */
const NAMES=[
  ['mares bluelink pro','BlueLink Pro',true],
  ['mares genius','Genius',true],
  ['puck pro u','Puck Pro Ultra',false],
  ['puck air','Puck Air 2',false],
  ['puck lite','Puck Lite',false],
  ['sirius l','Sirius L',false],
  ['quad ci','Quad Ci',false],
  ['sirius','Sirius',false],
  ['quad2','Quad 2',false],
  ['puck4','Puck 4',false],
  ['puck','Puck Pro EZ',false]
];
function advertised(name){
  const n=String(name||'').toLowerCase();
  return NAMES.find(x=>n.startsWith(x[0]))||null;
}

function oops(text,again){const e=new Error(text);if(again)e.again=true;return e}
const ODD='The dive computer sent something unexpected.';
const BADLOG='A dive in the computer’s log could not be read.';

/* ---- the link */

/* One command and its answer, tried once. `want` is the number of data bytes expected; with `flexible` the computer may send
   fewer (only the computers with their own radio do). */
async function once(io,st,cmd,data,want,flexible){
  const head=Uint8Array.of(cmd,cmd^0xA5);
  if(st.stream){
    await io.send(head,20);
    if(data&&data.length)await io.send(data,20);
    let seen=0;
    for(;;){
      const b=(await io.readBytes(1,TIMEOUT))[0];
      if(b===ACK)break;
      if(++seen>512)throw oops(ODD,true);
    }
    const body=await io.readBytes(want,TIMEOUT);
    if((await io.readBytes(1,TIMEOUT))[0]!==END)throw oops(ODD,true);
    return body;
  }
  await io.write(head);
  let got=await io.read(TIMEOUT);
  if(data&&data.length){
    /* the computer acknowledges the command, takes the payload, and then answers */
    await io.write(data);
    got=B.cat(got,await io.read(TIMEOUT));
  }
  if(got.length>BIGGEST||got.length<2||got.length-2>want)throw oops(ODD,true);
  if(got[0]!==ACK||got[got.length-1]!==END)throw oops(ODD,true);
  if(!flexible&&got.length-2!==want)throw oops(ODD,true);
  return got.slice(1,got.length-1);
}

/* The same, asked again a few times if the answer is garbled or does not come. */
async function ask(io,st,cmd,data,want,flexible){
  for(let tries=0;;tries++){
    try{return await once(io,st,cmd,data,want,flexible)}
    catch(e){
      if(!(e.again||e.timeout)||tries>=tune.retries)throw e;
      st.log('Asking again after: '+e.message);
      await io.sleep(tune.pause);
      io.purge();
    }
  }
}

/* A stretch of the computer's memory. */
async function readMemory(io,st,addr,len){
  const out=new Uint8Array(len);
  for(let o=0;o<len;){
    const n=Math.min(st.page,len-o),a=addr+o;
    const req=Uint8Array.of(a&255,a>>>8&255,a>>>16&255,a>>>24&255,n&255,n>>>8&255,n>>>16&255,n>>>24&255);
    out.set(await ask(io,st,CMD.read,req,n,false),o);
    o+=n;
  }
  return out;
}

/* One numbered object. Short ones come whole in the first answer; long ones announce their size and then arrive in pieces,
   asked for with two commands in turn so that a repeated piece can be told from the next one. */
async function readObject(io,st,index,sub){
  const req=new Uint8Array(16);
  req[0]=0x40;req[1]=index&255;req[2]=index>>>8&255;req[3]=sub&255;
  const first=await ask(io,st,CMD.objInit,req,16,false);
  if(first[1]!==req[1]||first[2]!==req[2]||first[3]!==req[3])throw oops(ODD);
  if(first[0]===0x42)return first.slice(4);
  if(first[0]===0x80){const e=oops(ODD);e.code=B.u32le(first,4);throw e}
  if(first[0]!==0x41)throw oops(ODD);
  const size=B.u32le(first,4),piece=st.stream?124:BIGGEST-3;
  if(size>0x1000000)throw oops(ODD);
  const out=new Uint8Array(size);
  let got=0;
  for(let k=0;got<size;k++){
    const turn=k&1,n=Math.min(piece,size-got);
    const part=await ask(io,st,turn?CMD.objOdd:CMD.objEven,null,n+1,true);
    if(part.length<2||part[0]>>4!==turn)throw oops(ODD);
    out.set(part.subarray(1),got);
    got+=part.length-1;
  }
  return out;
}

/* ---- the memory ring, read backwards from its newest byte */
function ringReader(fetch,begin,end,page,newest){
  const pages=new Map();
  let pos=newest;
  async function span(addr,n){            // n bytes at addr, not crossing the end of the ring
    const out=new Uint8Array(n);
    for(let o=0;o<n;){
      const a=addr+o,base=Math.floor(a/page)*page,from=Math.max(begin,base),to=Math.min(end,base+page);
      if(!pages.has(from))pages.set(from,await fetch(from,to-from));
      const k=Math.min(n-o,to-a);
      out.set(pages.get(from).subarray(a-from,a-from+k),o);
      o+=k;
    }
    return out;
  }
  return{
    async back(n){                        // the n bytes just before the current position, which then moves back past them
      const out=new Uint8Array(n);
      let left=n;
      while(left>0){
        if(pos===begin)pos=end;
        const k=Math.min(left,pos-begin);
        out.set(await span(pos-k,k),left-k);
        pos-=k;left-=k;
      }
      return out;
    }
  };
}

/* ---- the raw log (BlueLink Pro computers) */

/* Where things are in a dive's summary. div: what the surface pressure is divided by to give millibar. */
const SCUBA={settings:0x0C,date:0x02,depth:0x00,avg:0x26,atm:0x22,div:8,tmin:0x42,gases:0x10};
const SCUBA_AIR=Object.assign({},SCUBA,{tanks:0x5C});
const FREE_SMART={settings:0x08,date:0x20,time:0x0C,depth:0x1A,atm:0x18,div:1,tmin:0x1C};
const FREE_SMARTAIR={settings:0x08,date:0x22,time:0x0E,depth:0x1C,atm:0x1A,div:1,tmin:0x20};
const APNEA={settings:0x1C,date:0x40,time:0x24,depth:0x3A,atm:0x38,div:1,tmin:0x3E};

/* How a dive is built for a model and a kind of dive (0 air, 1 gauge, 2 nitrox, 3 freedive).
   tail: the bytes at the very end of the dive that hold its kind and its number of samples. */
function rawShape(model,mode){
  const free=mode===3;
  switch(model){
    case 'Quad Air':return{tail:0x84,head:0x84,sample:12,lay:SCUBA_AIR};
    case 'Smart':return free?{tail:4,head:0x2E,sample:6,lay:FREE_SMART}:{tail:4,head:0x5C,sample:8,lay:SCUBA};
    case 'Smart Air':return free?{tail:4,head:0x30,sample:6,lay:FREE_SMARTAIR}:{tail:4,head:0x84,sample:12,lay:SCUBA_AIR};
    case 'Smart Apnea':return{tail:6,head:0x50,sample:14,lay:APNEA};
    default:return{tail:0x5C,head:0x5C,sample:8,lay:SCUBA};
  }
}
const isSmart=m=>m==='Smart'||m==='Smart Air'||m==='Smart Apnea';
/* the kind of dive and the number of samples, from the last `tail` bytes of a dive */
function rawTail(model,tail){
  return isSmart(model)?{type:B.u16le(tail,2),count:B.u16le(tail,0)}:{type:B.u16le(tail,0),count:B.u16le(tail,2)};
}
/* the summary fields start four bytes in, after the kind and count, except on the Smarts where those come last */
const rawBase=(model,length,shape)=>length-shape.head+(isSmart(model)?0:4);
function rawSize(model,shape,count,head){
  let n=4+shape.head+count*shape.sample;
  if(shape.lay.tanks!=null)n+=Math.floor(count/4)*8;
  else if(model==='Smart Apnea'){
    const p=isSmart(model)?0:4;
    n+=B.u32le(head,p+0x24)*(1<<(B.u16le(head,p+0x1C)>>9&3))*2;
  }
  return n;
}

/* litres from the size a computer set to imperial units stores: cubic feet of gas at the working pressure in psi */
function litres(volume,work,metric){
  if(!volume)return undefined;
  if(metric)return volume;
  if(!work)return undefined;
  return Math.round(volume*28.316846592/(work*6894.75729/101325)*10)/10;
}
function clean(d){for(const k of Object.keys(d))if(d[k]===undefined||d[k]===null)delete d[k];return d}
const r1=x=>Math.round(x*10)/10;

function parseRaw(model,data,serial){
  if(data.length<8)throw oops(BADLOG);
  const length=B.u32le(data,0);
  if(length>data.length)throw oops(BADLOG);
  const probe=rawShape(model,0);
  if(length<4+probe.tail)throw oops(BADLOG);
  const t=rawTail(model,data.subarray(length-probe.tail,length));
  const mode=t.type&3,shape=rawShape(model,mode),lay=shape.lay,count=t.count;
  if(length<4+shape.head)throw oops(BADLOG);
  const p=rawBase(model,length,shape);
  if(rawSize(model,shape,count,data.subarray(length-shape.head,length))!==length)throw oops(BADLOG);

  const settings=B.u16le(data,p+lay.settings);
  const apnea=model==='Smart Apnea';
  const rate=apnea?1<<(settings>>9&3):1;
  const step=apnea?1/rate:[1,5,10,20][settings>>10&3];
  const metric=!!(settings&0x0100);

  const gases=[];
  if(lay.gases!=null){
    if(mode===0)gases.push({o2:21,he:0});
    else if(mode===2)for(let i=0;i<3;i++){
      const o=p+lay.gases+i*4;
      if(data[o+1]&0x80)break;       // the gases in use come first
      gases.push({o2:data[o],he:0});
    }
  }
  const tanks=[];
  if(lay.tanks!=null)for(let i=0;i<3;i++){
    const p0=B.u16le(data,p+lay.tanks+i*4),p1=B.u16le(data,p+lay.tanks+i*4+2);
    if(p0===0&&(p1===0||p1===36000))break;
    tanks.push(clean({p0:p0/100,p1:p1/100,vol:litres(B.u16le(data,p+lay.tanks+12+i*8),B.u16le(data,p+lay.tanks+14+i*8),metric)}));
  }

  const samples=[];
  let o=4,time=0,last=-1;
  for(let i=0;i<count;){
    if(apnea){
      /* one record for each descent: the time spent at the surface first, then its depths */
      const down=B.u16le(data,o+2);
      time+=B.u16le(data,o+4);
      samples.push({t:time,d:0});
      o+=shape.sample;i++;
      for(let k=0;k<down*rate;k++){
        time+=step;
        samples.push({t:Math.round(time*1000)/1000,d:B.u16le(data,o)/10});
        o+=2;
      }
    }else if(mode===3){
      /* a freedive keeps only how long and how deep each descent was */
      time+=B.u16le(data,o+4);
      samples.push({t:time,d:0});
      time+=B.u16le(data,o+2);
      samples.push({t:time,d:B.u16le(data,o)/10});
      o+=shape.sample;i++;
    }else{
      time+=step;
      const s={t:time,d:B.u16le(data,o)/10,temp:(B.u16le(data,o+2)&0x0FFF)/10},gas=data[o+3]>>4;
      if(gases.length){
        if(gas>=gases.length)throw oops(BADLOG);
        if(gas!==last){s.gas=gas;last=gas}
      }
      o+=shape.sample;i++;
      if(lay.tanks!=null&&i%4===0){
        /* every fourth sample is followed by the pressure of the tank being breathed */
        if(gas===0&&tanks.length)s.p=B.u16le(data,o)/100;
        o+=8;
      }
      samples.push(s);
    }
  }

  const start=B.stamp(B.u16le(data,p+lay.date+8)+1900,B.u16le(data,p+lay.date+6)+1,B.u16le(data,p+lay.date+4),B.u16le(data,p+lay.date),B.u16le(data,p+lay.date+2));
  if(!start)throw oops(BADLOG);
  /* without a stored length the dive is its samples less the three minutes the computer waits at the surface before closing it */
  const duration=lay.time!=null?B.u16le(data,p+lay.time):Math.max(0,count*step-180);
  const water=apnea?((settings&0x3F)===0?'fresh':'salt'):(settings&0x10?'fresh':'salt');
  return clean({
    fp:B.hex(data.subarray(p+lay.date,p+lay.date+10)),
    start,duration,
    maxDepth:B.u16le(data,p+lay.depth)/10,
    avgDepth:lay.avg!=null?B.u16le(data,p+lay.avg)/10:undefined,
    tMin:B.i16le(data,p+lay.tmin)/10,
    mode:mode===3?'free':mode===1?'gauge':'oc-rec',
    water,
    surfP:B.u16le(data,p+lay.atm)/(1000*lay.div),
    gases:gases.length?gases:undefined,
    tanks:tanks.length?tanks:undefined,
    serial:serial||undefined,
    samples
  });
}

async function downloadRaw(io,ctx,st,product){
  let ring=product.ring;
  if(product.model==='Quad'){
    /* the Quad was made with two sizes of memory */
    try{if(B.u32le(await ask(io,st,CMD.flash,null,4,false),0)>0x40000)ring=LARGE}
    catch(e){if(!(e.again||e.timeout))throw e;ctx.log('The memory size could not be read; assuming the smaller one.')}
  }
  const begin=ring[0],end=ring[1];
  const serial=String(B.u32le(await readMemory(io,st,0x0C,4),0));
  /* where the newest dive ends; older firmware keeps this at the first address, newer at the second */
  let newest=0;
  for(const at of [0x2001,0x3001]){
    newest=B.u32le(await readMemory(io,st,at,4),0);
    if(newest>=begin&&newest<end)break;
  }
  if(newest<begin||newest>=end){
    if(newest===0xFFFFFFFF){ctx.log('The log is empty.');return}
    throw oops(ODD);
  }
  const rb=ringReader((a,n)=>readMemory(io,st,a,n),begin,end,st.page,newest);
  const model=product.model,tailLen=rawShape(model,0).tail;
  let room=end-begin;
  for(let n=1;room>=tailLen+4;n++){
    if(ctx.cancelled())return;
    ctx.progress('Downloading dive '+n+'…');
    const tail=await rb.back(tailLen),t=rawTail(model,tail);
    if(t.count===0xFFFF||t.type===0xFFFF)break;
    const shape=rawShape(model,t.type&3);
    if(room<shape.head)break;
    const head=B.cat(await rb.back(shape.head-tailLen),tail);
    const size=rawSize(model,shape,t.count,head);
    if(room<size)break;                 // the oldest dive, partly overwritten
    const at=(isSmart(model)?0:4)+shape.lay.date;
    if(ctx.known(B.hex(head.subarray(at,at+10)))){ctx.log('Reached a dive already downloaded.');return}
    const dive=B.cat(await rb.back(size-shape.head),head);
    room-=size;
    if(B.u32le(dive,0)!==size)break;    // not a dive: the log ends here
    ctx.dive(parseRaw(model,dive,serial));
  }
}

/* ---- the object log (Genius and later) */
const RECORDS={DSTR:58,TISS:138,DPRS:34,SDPT:78,AIRS:16,DEND:162};

function parseObject(data,serial){
  if(data.length<20)throw oops(BADLOG);
  const major=data[3],minor=data[2];
  if(B.u16le(data,0)!==1||(major<<8|minor)>0x0200)throw oops(BADLOG);
  /* one variant has eight more bytes in the middle of the summary, and versions from 1.0 on sixteen more at its end */
  const x=data[0x10]===1?8:0,head=0xB8+x+(major>=1?16:0);
  if(head>data.length)throw oops(BADLOG);
  const count=B.u16le(data,0x20+x),settings=B.u32le(data,0x0C),mode=settings&15,metric=!!data[0x34+x];
  const profile=data.length>=head+4;
  const pType=profile?B.u16le(data,head):0,pVer=profile?data[head+3]<<8|data[head+2]:0;
  /* how long the computer waits at the surface before closing the dive: three minutes, or a setting on newer firmware */
  const wait=profile&&pType===0&&pVer>=0x0100?settings>>>13&0x3F:3;

  const gases=[],tanks=[];
  for(let i=0;i<5;i++){
    const o=0x54+x+i*20,mix=B.u32le(data,o),p0=B.u16le(data,o+4),p1=B.u16le(data,o+6);
    if((mix>>>21&3)!==0&&gases.length===i)gases.push({o2:mix&0x7F,he:mix>>>14&0x7F});
    if((p0!==0||(p1!==0&&p1!==36000))&&tanks.length===i)
      tanks.push(clean({p0:p0/100,p1:p1/100,vol:litres(B.u16le(data,o+8),B.u16le(data,o+10),metric)}));
  }

  const samples=[];
  let deco=0;
  if(profile){
    if(pType>1||(pType===0&&pVer>0x0200)||(pType===1&&pVer>0x0002))throw oops(BADLOG);
    let o=head+4,time=0,last=-1,tank=-1;
    while(o<data.length){
      if(o+10>data.length)throw oops(BADLOG);
      const kind=B.ascii(data.subarray(o,o+4)),len=RECORDS[kind];
      if(!len||o+len>data.length)throw oops(BADLOG);
      if(!B.eq(data.subarray(o,o+4),data.subarray(o+len-4,o+len)))throw oops(BADLOG);
      if(B.u16le(data,o+len-6)!==C.crc16ccitt(data.subarray(o+4,o+len-6),0,0))throw oops(BADLOG);
      const b=o+4;
      if(kind==='DPRS'||kind==='SDPT'){
        const scr=kind==='SDPT',misc=B.u32le(data,b+(scr?0x18:0x14)),gas=misc>>>6&15;
        time+=5;
        const s={t:time,d:B.u16le(data,b+(scr?2:0))/10,temp:B.u16le(data,b+(scr?6:4))/10};
        if(gases.length){
          if(gas>=gases.length)throw oops(BADLOG);
          if(gas!==last){s.gas=gas;last=gas}
        }
        tank=gas;
        s.deco=!!(misc>>>(scr?10:18)&1);
        if(s.deco)deco+=5;
        samples.push(s);
      }else if(kind==='AIRS'){
        /* the pressure of the tank being breathed, belonging to the sample before it */
        if(tank===0&&tanks.length&&samples.length)samples[samples.length-1].p=B.u16le(data,b)/100;
      }
      o+=len;
    }
  }

  const ts=B.u32le(data,0x08);
  const start=B.stamp(ts>>>20&0xFFF,ts>>>16&15,ts>>>11&31,ts&31,ts>>>5&63);
  if(!start)throw oops(BADLOG);
  const salt=settings>>>5&3;
  return clean({
    fp:B.hex(data.subarray(8,12)),
    start,
    duration:Math.max(0,count*5-wait*60),
    maxDepth:B.u16le(data,0x22+x)/10,
    avgDepth:B.u16le(data,0x24+x)/10,
    tMin:B.i16le(data,0x28+x)/10,
    mode:mode===4?'gauge':mode===5?'free':mode===6?'ccr':mode===3?'oc-tec':'oc-rec',
    water:salt===0?'fresh':salt<3?'salt':undefined,
    surfP:B.u16le(data,0x3E+x)/1000,
    gases:gases.length?gases:undefined,
    tanks:tanks.length?tanks:undefined,
    decoSec:profile?deco:undefined,
    serial:serial||undefined,
    samples
  });
}

async function downloadObjects(io,ctx,st){
  const model=await readObject(io,st,0x2000,2);
  if(model.length<4)throw oops(ODD);
  ctx.log('Model number '+B.u32le(model,0));
  const id=await readObject(io,st,0x2000,4);
  if(id.length<16)throw oops(ODD);
  /* the serial number is the digits that open the last six characters of the identity text */
  const serial=String(parseInt(String.fromCharCode(...id.subarray(10,16)),10)||0);
  const n=await readObject(io,st,0x2008,1);
  if(n.length<2)throw oops(ODD);
  const total=B.u16le(n,0);
  ctx.log(total+' dives in the log.');
  for(let i=0;i<total;i++){
    if(ctx.cancelled())return;
    ctx.progress('Downloading dive '+(i+1)+' of '+total+'…');
    const head=await readObject(io,st,0x3000+i,2);
    if(head.length<12)throw oops(ODD);
    if(ctx.known(B.hex(head.subarray(8,12)))){ctx.log('Reached a dive already downloaded.');return}
    let body=new Uint8Array(0);
    try{body=await readObject(io,st,0x3000+i,3)}
    catch(e){
      if(e.code!==NOT_STORED)throw e;
      ctx.log('Dive '+(i+1)+' has no profile stored; keeping its summary.');
    }
    ctx.dive(parseObject(B.cat(head,body),serial));
  }
}

async function download(io,ctx){
  const who=advertised(io.name);
  /* a name we do not know is treated as the BlueLink Pro, which every older model goes through */
  const st={stream:who?who[2]:true,page:256,log:t=>ctx.log(t)};
  io.purge();
  ctx.progress('Connecting…');
  const version=await ask(io,st,CMD.version,null,140,false);
  const field=version.subarray(0x46,0x56),zero=field.indexOf(0);
  const called=String.fromCharCode(...field.subarray(0,zero<0?16:zero));
  let product=PRODUCTS[called];
  ctx.log('The computer calls itself "'+called+'".');
  if(ctx.setModel&&PRODUCTS[called])ctx.setModel(called);
  if(!product){ctx.log('That is not a model this reader knows; reading it like the oldest of the family.');product=UNKNOWN}
  st.page=product.page||256;
  if(product.kind==='object')await downloadObjects(io,ctx,st);
  else await downloadRaw(io,ctx,st,product);
}

DC.register({
  id:'mares',
  brand:'Mares',
  models:['Genius','Sirius','Sirius L','Quad','Quad 2','Quad Air','Quad Ci','Smart','Smart Air','Smart Apnea','Puck Pro','Puck Pro +',
    'Puck Pro EZ','Puck Pro Ultra','Puck 4','Puck Air 2','Puck Lite'],
  match(dev){const w=advertised(dev.name);return w?w[1]:null},
  download
});

if(typeof module!=='undefined')module.exports={download,parseRaw,parseObject,advertised,ringReader,rawShape,tune,PRODUCTS};
})(typeof window!=='undefined'?window:globalThis);
