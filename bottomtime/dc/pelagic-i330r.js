/* Aqualung i330R, i330R Console, and Apeks DSX.

   These talk in small framed packets: a start byte, a flag, a command, a checksum, a length, and the payload. An answer is
   any number of data packets followed by a closing packet that carries a result code. Before anything can be read the
   computer wants an access code; the first time, the diver types the PIN the computer shows and the computer hands out a
   code, which is kept for next time.

   The logbook and the profiles live in the computer's flash memory, which is read in blocks by address. A dive is its
   logbook entry followed by its stretch of the profile area: a block of settings, the samples, and a summary. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B,C=DC.C;

const DSX=0x4741,I330R=0x4744,I330R_C=0x474D;
const NAMES={[DSX]:'Apeks DSX',[I330R]:'i330R',[I330R_C]:'i330R Console'};

/* where things are in memory, per kind of computer. `newestLast`: the DSX keeps its logbook as a ring with the newest entry
   at the end; the i330R keeps the newest entry at the start of the area. */
const LAYOUT_I330R={logBegin:0x00102000,logEnd:0x00106000,entry:64,newestLast:false,profBegin:0x0010A000,profEnd:0x00400000,settings:80,summary:48,sample:16};
const LAYOUT_DSX={logBegin:0x00800000,logEnd:0x00880000,entry:512,newestLast:true,profBegin:0x01000000,profEnd:0x02000000,settings:256,summary:64,sample:32};
const layoutOf=model=>model===DSX?LAYOUT_DSX:LAYOUT_I330R;

const START=0xCD;
const F_NONE=0x00,F_REQUEST=0x40,F_DATA=0x80,F_LAST=0xC0;
const CMD={accessRequest:0xFA,accessCode:0xFB,auth:0x97,wake:0x22,hwCal:0x27,flashMap:0x2F,readFlash:0x0D};
const READY=1,DONE=2,BAD_CODE=13;
const BLOCK=4096;        /* flash is read this many bytes at a time */
const tune={timeout:3000,retryMs:1000,retries:3,pinTries:3};

const FEET=0.3048,PSI_BAR=6894.75729/100000;
const round=(v,n)=>{const k=Math.pow(10,n);return Math.round(v*k)/k};
const fahrenheit10=v=>round((v/10-32)*5/9,1);
const feet10=v=>round(v/10*FEET,2);

/* errors: `again` marks the kind worth one more try (a garbled packet), `denied` a refused access code */
function oops(text,flag){const e=new Error(text);if(flag)e[flag]=true;return e}
const garbled=()=>oops('The dive computer sent something unexpected.','again');

/* the packet checksum: one byte, folded over the whole packet with the checksum's own place left at zero */
function sum(bytes){
  let c=0;
  for(const x of bytes){const a=c^x,b=(a>>7)^(a>>4)^a;c=((b<<4)^(b<<1))&255}
  return c;
}
function frame(cmd,flag,payload){
  const p=payload||[];
  if(p.length>255)throw new Error('That is too much to send in one packet.');
  const out=new Uint8Array(5+p.length);
  out[0]=START;out[1]=flag;out[2]=cmd;out[4]=p.length;out.set(p,5);
  out[3]=sum(out);
  return out;
}
/* takes a packet apart, or throws if it is not a sound one for this command */
function unframe(pkt,cmd){
  if(pkt.length<5||pkt[0]!==START||pkt[2]!==cmd)throw garbled();
  const n=pkt[4];
  if(n+5>pkt.length)throw garbled();
  const copy=pkt.slice(0,n+5),want=copy[3];copy[3]=0;
  if(sum(copy)!==want)throw garbled();
  return{last:(pkt[1]&F_LAST)===F_LAST,payload:copy.subarray(5)};
}

/* one command and its whole answer: `size` bytes of data and the result code `expect` */
async function exchange(io,cmd,flag,payload,size,expect){
  await io.write(frame(cmd,flag,payload));
  const out=new Uint8Array(size);let got=0,code=0;
  for(;;){
    const p=unframe(await io.read(tune.timeout),cmd);
    if(p.last){if(p.payload.length)code=p.payload[0];break}
    if(got<size)out.set(p.payload.subarray(0,Math.min(p.payload.length,size-got)),got);
    got+=p.payload.length;
  }
  if(code===BAD_CODE)throw oops('The dive computer refused the access code.','denied');
  if(got!==size||code!==expect)throw garbled();
  return out;
}

const ZERO9=new Uint8Array(9);
async function requestAccess(io,code){
  await exchange(io,CMD.accessRequest,F_REQUEST,ZERO9,0,READY);
  await exchange(io,CMD.accessRequest,F_DATA,code,0,DONE);
}
/* the PIN goes out as six bytes, one digit each, padded with zeros in front */
function pinBytes(pin){
  const s=String(pin).trim();
  if(!/^\d{1,6}$/.test(s))return null;
  const out=new Uint8Array(6);
  for(let i=0;i<s.length;i++)out[6-s.length+i]=s.charCodeAt(i)-48;
  return out;
}
async function redeemPin(io,pin){
  await exchange(io,CMD.accessCode,F_REQUEST,ZERO9,0,READY);
  return exchange(io,CMD.accessCode,F_DATA,pin,16,DONE);
}

/* gets the computer to let us in, asking the diver for the PIN when the remembered code is missing or no longer good */
async function unlock(io,ctx){
  let code=new Uint8Array(16);
  const kept=ctx.get?await ctx.get('accesscode'):null;
  if(kept&&/^[0-9a-f]{32}$/i.test(kept))code=B.unhex(kept);
  for(let tries=0;;tries++){
    let ok=true;
    try{await requestAccess(io,code)}catch(e){if(!e.denied)throw e;ok=false}
    /* a code of all zeros means we never had one, whatever the computer said to it */
    if(ok&&code.some(x=>x))return;
    if(tries>=tune.pinTries)throw new Error('The dive computer did not accept the PIN.');
    ctx.log(ok?'No access code yet.':'The stored access code was refused.');
    let pin=null,again=false;
    while(!pin){
      const typed=await ctx.ask(again?'The PIN is up to six digits. Type the PIN shown on the dive computer.':'Type the PIN shown on the dive computer.');
      if(typed==null)throw new Error('The download was cancelled.');
      pin=pinBytes(typed);again=true;
    }
    try{code=await redeemPin(io,pin)}
    catch(e){if(e.denied)throw new Error('The dive computer did not accept the PIN.');throw e}
    if(ctx.set)await ctx.set('accesscode',B.hex(code));
  }
}

/* a 256-byte table that ends in its own CRC */
async function table(io,cmd,args){
  const t=await exchange(io,cmd,F_REQUEST,args,256,DONE);
  if(B.u16be(t,254)!==C.crc16ccitt(t.subarray(0,254),0xFFFF,0))throw garbled();
  return t;
}

/* reads `size` bytes of flash at `address`. Reading changes nothing, so a garbled or missing answer is simply asked for again. */
async function readFlash(io,ctx,address,size){
  const args=new Uint8Array(9);
  for(let i=0;i<4;i++){args[i]=(address>>>(8*i))&255;args[4+i]=(size>>>(8*i))&255}
  for(let tries=0;;tries++){
    try{return await exchange(io,CMD.readFlash,F_NONE,args,size,DONE)}
    catch(e){
      if(!(e.again||e.timeout)||tries>=tune.retries)throw e;
      ctx.log('Reading memory at 0x'+address.toString(16)+' failed, trying again ('+(tries+1)+' of '+tune.retries+').');
      /* let the computer finish what it was sending, then forget it */
      await io.sleep(tune.retryMs);io.purge();
    }
  }
}

/* how far it is from a to b going forwards round a ring of n bytes; a ring whose ends meet counts as `same` */
const span=(a,b,n,same)=>a<b?b-a:a>b?n-(a-b):same;

/* Reads a ring of flash a piece at a time, forwards from `at` or backwards ending at `at`, fetching whole blocks as needed. */
function ring(read,begin,end,at,backward){
  let addr=at,buf=null,base=0;
  return async function take(n){
    const out=new Uint8Array(n);let done=0;
    while(done<n){
      if(backward){
        if(addr===begin)addr=end;
        if(!buf||addr<=base||addr>base+BLOCK){
          base=Math.max(begin,Math.min(end,Math.ceil(addr/16)*16)-BLOCK);
          buf=await read(base,BLOCK);
        }
        const k=Math.min(n-done,addr-base);
        out.set(buf.subarray(addr-k-base,addr-base),n-done-k);
        addr-=k;done+=k;
      }else{
        if(addr===end)addr=begin;
        if(!buf||addr<base||addr>=base+BLOCK){
          base=Math.min(Math.floor(addr/16)*16,end-BLOCK);
          buf=await read(base,BLOCK);
        }
        const k=Math.min(n-done,base+BLOCK-addr);
        out.set(buf.subarray(addr-base,addr-base+k),done);
        addr+=k;done+=k;
      }
    }
    return out;
  };
}

const blank=a=>a.every(x=>x===0xFF);

/* ---- one dive's bytes -> a dive. `data` is the logbook entry followed by the dive's stretch of the profile area. */
function parse(model,data,extra){
  const L=layoutOf(model),dsx=model===DSX;
  const head=L.entry+L.settings;
  if(data.length<head+L.summary)throw new Error('The dive computer sent a dive that is too short to read.');
  const set=L.entry,foot=data.length-L.summary;
  const dive=Object.assign({fp:B.hex(data.subarray(0,L.entry))},extra||{});

  dive.start=B.stamp(2000+data[7],data[6],data[5],data[3],data[4]);
  if(!dive.start)throw new Error('The dive computer sent a dive with a date that makes no sense.');

  const kind=dsx?data[45]:data[2];
  let free=false,gasCount=0;
  if(dsx){
    /* 0 closed circuit, 1 open circuit, 2 sidemount, 3 sidemount gauge, 4 gauge */
    if(kind>4)throw new Error('The dive computer sent a dive in a mode this app does not know.');
    dive.mode=kind===0?'ccr':kind<3?'oc-tec':'gauge';
    gasCount=kind<3?6:0;
  }else{
    if(kind>2)throw new Error('The dive computer sent a dive in a mode this app does not know.');
    dive.mode=['oc-rec','gauge','free'][kind];
    free=kind===2;gasCount=free?0:3;
  }

  /* the gas list. An unset gas reads as zero and is taken as air; the i330R also writes air as 20. */
  if(gasCount){
    dive.gases=[];
    for(let i=0;i<gasCount;i++){
      let o2,he=0;
      if(dsx){o2=data[set+0x89+kind*16+i];he=data[0xB9+kind*16+i]}
      else{o2=data[set+16+i];if(o2===20)o2=21}
      dive.gases.push({o2:o2||21,he});
    }
  }
  if(dsx)dive.gf=[data[set+0x70],data[set+0x71]];
  else dive.water=B.u32le(data,set+12)&0x10000?'fresh':'salt';

  /* the samples */
  const step=free?1:data[set+36];
  if(!step)throw new Error('The dive computer sent a dive without a sample interval.');
  const size=free?4:L.sample;
  /* the DSX notes the first tank pressure before the samples; 10000 there means no transmitter was paired */
  const air=dsx&&B.u16le(data,head-8+2)!==10000;
  const tanks=[],tankAt={};
  const samples=[];
  let t=0,gasNow=-1,decoSec=0,tMin=null;
  for(let o=head;o+size<=foot;){
    const s=data.subarray(o,o+size);
    if(blank(s)||(!free&&s.every(x=>x===0))){o+=size;continue}
    const type=free?0:s[0];
    if(type===0xBB){
      /* time spent at the surface in the middle of the dive: minutes and seconds, each as two decimal digits */
      if(o+16>foot)throw new Error('The dive computer sent a dive that ends in the middle of a sample.');
      const n=Math.floor((60*B.bcd(s[1])+B.bcd(s[2]))/step);
      for(let i=0;i<n;i++){t+=step;samples.push({t,d:0})}
      o+=16;continue;
    }
    o+=size;
    if(type===0xAA)continue;      /* a tank switch marker; the samples that follow carry what matters */
    t+=step;
    if(free){samples.push({t,d:feet10(B.u16le(s,0))});continue}
    const x={t,d:feet10(B.u16le(s,2)),temp:fahrenheit10(B.u16le(s,10))};
    if(tMin===null||x.temp<tMin)tMin=x.temp;
    if(dsx){
      const n=s[0]>>4;      /* the gas and tank in use, counted from one */
      if(air&&n){
        const bar=round(B.u16le(s,14)*PSI_BAR,1);
        if(tankAt[n]===undefined){tankAt[n]=tanks.length;tanks.push({p0:bar,p1:bar})}
        tanks[tankAt[n]].p1=bar;
        if(tankAt[n]===0)x.p=bar;
      }
      if(gasCount&&n!==gasNow){
        if(n<1||n>gasCount)throw new Error('The dive computer sent a dive with a gas it does not list.');
        x.gas=n-1;gasNow=n;
      }
    }
    /* a stop depth means the diver owes decompression */
    x.deco=s[8]>0;
    if(x.deco)decoSec+=step;
    samples.push(x);
  }
  dive.samples=samples;
  if(tanks.length)dive.tanks=tanks;
  if(!free)dive.decoSec=decoSec;

  /* the summary after the samples */
  dive.duration=dsx?B.u16le(data,foot+8):t;
  dive.maxDepth=feet10(B.u16le(data,foot+10));
  dive.avgDepth=feet10(B.u16le(data,foot+12));
  if(dsx)dive.tMin=fahrenheit10(B.u16le(data,foot+16));
  else if(tMin!==null)dive.tMin=tMin;
  return dive;
}

/* the advertised name is the two letters of the model's code followed by nothing but digits (the serial number) */
function match(dev){
  const name=String(dev&&dev.name||'');
  if(name.length<2||!/^\d*$/.test(name.slice(2)))return null;
  const p=name.slice(0,2).toUpperCase();
  return NAMES[p.charCodeAt(0)<<8|p.charCodeAt(1)]||null;
}
function modelOfName(name){const p=String(name||'').slice(0,2).toUpperCase();return p.length===2?p.charCodeAt(0)<<8|p.charCodeAt(1):0}

async function download(io,ctx){
  ctx.progress('Connecting…');
  await unlock(io,ctx);

  /* waking the computer gives its identity, which holds the model's code */
  const id=await exchange(io,CMD.wake,F_REQUEST,[0,0,0,0,0x0C,0,0,0,0],16,DONE);
  let model=B.u16be(id,12);
  ctx.log('Identity '+B.hex(id));
  if(!NAMES[model]){
    const byName=modelOfName(io.name);
    if(!NAMES[byName])throw new Error('This dive computer is not one this app knows.');
    ctx.log('Unknown model 0x'+model.toString(16)+', going by the name instead.');
    model=byName;
  }
  const L=layoutOf(model);
  await exchange(io,CMD.auth,F_REQUEST,model===DSX?[0xFF,0xFF,0xFF,0xFF,0,0,0,0,0]:[0x37,0x30,0x31,0x55,0,0,0,0,0],0,READY);

  const cal=await table(io,CMD.hwCal,[0,0,0,0,0,1,0,0,0]);
  const map=await table(io,CMD.flashMap,ZERO9);
  const serial=String(B.bcd(cal[12])+B.bcd(cal[13])*100+B.bcd(cal[14])*10000);

  /* the map says where the logbook and profile areas are, and how far they are filled */
  const area=o=>{const lo=B.u32le(map,o);let hi=B.u32le(map,o+4);if(lo&&hi)hi+=1;return{lo,hi,first:B.u32le(map,o+8),last:B.u32le(map,o+12)}};
  const log=area(0x50),prof=area(0x70);
  if(log.lo!==L.logBegin||log.hi!==L.logEnd||prof.lo!==L.profBegin||prof.hi!==L.profEnd)
    throw new Error('The dive computer\'s memory is not laid out the way this app expects.');
  let from=L.newestLast?log.first:log.lo,to=L.newestLast?log.last:log.last+1;
  const inLog=a=>a>=L.logBegin&&a<=L.logEnd;
  /* a bad pointer at the far (oldest) end can be lived with by reading the whole area; one at the newest end cannot */
  if(L.newestLast){
    if(!inLog(to))throw new Error('The dive computer\'s logbook could not be found.');
    if(!inLog(from)){ctx.log('Bad logbook pointer, reading the whole logbook.');from=to}
  }else{
    if(!inLog(from))throw new Error('The dive computer\'s logbook could not be found.');
    if(!inLog(to)){ctx.log('Bad logbook pointer, reading the whole logbook.');to=from}
  }
  const logSize=L.logEnd-L.logBegin;
  const total=Math.floor(span(from,to,logSize,logSize)/L.entry);
  ctx.log('Logbook 0x'+from.toString(16)+' to 0x'+to.toString(16)+', '+total+' entries.');

  const read=(a,n)=>readFlash(io,ctx,a,n);

  /* the logbook, newest entry first, as far as the first dive Slate already has */
  ctx.progress('Reading the logbook…');
  const next=ring(read,L.logBegin,L.logEnd,L.newestLast?to:from,L.newestLast);
  const entries=[];
  for(let i=0;i<total;i++){
    if(ctx.cancelled())return;
    const e=await next(L.entry);
    if(blank(e))continue;      /* never written */
    if(await ctx.known(B.hex(e)))break;
    entries.push(e);
  }
  if(!entries.length){ctx.log('No new dives.');return}

  /* the profiles, again newest first, read backwards in one sweep including any unused bytes between two dives */
  const profSize=L.profEnd-L.profBegin;
  const inProf=a=>a>=L.profBegin&&a<=L.profEnd;
  let back=null,prev=0,left=profSize;
  for(let i=0;i<entries.length;i++){
    if(ctx.cancelled())return;
    const e=entries[i],a=B.u32le(e,8),b=B.u32le(e,12);
    if(!inProf(a)||!inProf(b)){ctx.log('Dive '+(i+1)+' points outside the profile memory; skipped.');continue}
    if(!back){back=ring(read,L.profBegin,L.profEnd,b,true);prev=b}
    const size=span(a,b,profSize,profSize),gap=span(b,prev,profSize,0);
    if(gap)ctx.log('There are '+gap+' unused bytes after dive '+(i+1)+'.');
    /* older dives whose profile has since been overwritten cannot be had */
    if(size+gap>left){ctx.log('The profiles of dive '+(i+1)+' and older have been overwritten.');break}
    ctx.progress('Downloading dive '+(i+1)+' of '+entries.length+'…');
    const body=(await back(size+gap)).subarray(0,size);
    left-=size+gap;prev=a;
    await ctx.dive(parse(model,B.cat(e,body),{serial}));
  }
}

DC.register({
  id:'pelagic-i330r',
  brand:'Aqualung',
  models:['i330R','i330R Console','Apeks DSX'],
  match,
  download
});

if(typeof module!=='undefined')module.exports={match,parse,sum,frame,unframe,pinBytes,ring,span,tune,
  DSX,I330R,I330R_C,LAYOUT_I330R,LAYOUT_DSX,CMD,START,F_NONE,F_REQUEST,F_DATA,F_LAST,READY,DONE,BAD_CODE};
})(typeof window!=='undefined'?window:globalThis);
