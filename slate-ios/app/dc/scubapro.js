/* Scubapro (Uwatec Smart family) over Bluetooth LE: G2, G2 Console, G2 TEK, G2 HUD, G3, Aladin A1, Aladin A2,
   Aladin Sport Matrix, Aladin H Matrix, Luna 2.0, and Luna 2.0 AI.

   The computer answers a handful of one-byte commands. There is no way to list dives or fetch one at a time: it is asked for
   everything logged after a given moment and sends the lot as one stream, oldest dive first. Each dive in the stream begins
   with a four-byte marker and its own length, so the stream is cut up from the end to hand over the newest dive first.

   Over Bluetooth every packet, in both directions, has one extra byte in front of the payload. Going out it is the payload's
   length. Coming in it is the length for short answers and a running counter for long ones, so it is ignored. The link has
   no checksum of its own; the only checks possible are that the sizes agree. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B;

const CMD={model:0x10,hardware:0x11,software:0x13,serial:0x14,clock:0x1A,data:0xC4,size:0xC6};

/* the model number the computer reports -> what it is. These all share one log layout. */
const MODELS={0x17:'Aladin Sport Matrix',0x25:'Aladin A1',0x28:'Aladin A2',0x31:'G2 TEK',0x32:'G2',0x34:'G3',0x42:'G2 HUD',
  0x50:'Luna 2.0 AI',0x51:'Luna 2.0'};
/* the names these computers advertise (compared whole, ignoring case) -> the model to show before it has been asked */
const NAMES={'g2':'G2','aladin':'Aladin Sport Matrix','hud':'G2 HUD','a1':'Aladin A1','a2':'Aladin A2','g2 tek':'G2 TEK',
  'galileo 3':'G3','luna 2.0 ai':'Luna 2.0 AI','luna 2.0':'Luna 2.0'};

const MARKER=[0xA5,0xA5,0x5A,0x5A];
const HEADER=84;                 // bytes before the profile starts
const AT={stamp:8,zone:16,maxDepth:22,minutes:26,tMin:30,settings:68};
const FREEDIVE=0x80,GAUGE=0x1000,SALT=0x100000;
const Y2K=946684800;             // the log counts half seconds from the start of 2000
const MAXGASES=10;

const odd=()=>new Error('The dive computer sent something unexpected.');
const damaged=()=>new Error('A dive in the log could not be read.');

/* ---- talking to the computer */

async function send(io,cmd,params){
  const p=params||[];
  await io.write(Uint8Array.from([p.length+1,cmd,...p]));
}
/* gathers n bytes of answer from as many packets as it takes, dropping the first byte of each */
async function receive(io,n,tick){
  const out=new Uint8Array(n);let got=0;
  while(got<n){
    const pkt=await io.read(5000);
    if(pkt.length<1)throw odd();
    const len=pkt.length-1;
    if(len>n-got)throw odd();
    out.set(pkt.subarray(1),got);got+=len;
    if(tick&&tick(got)===false)return null;
  }
  return out;
}
async function ask(io,cmd,params,n){await send(io,cmd,params);return receive(io,n)}

/* ---- cutting the stream into dives, newest first. Each is {bytes, fp}. */
function split(stream){
  const dives=[];let end=stream.length;
  for(let at=stream.length-8;at>=0;at--){
    if(!MARKER.every((x,i)=>stream[at+i]===x))continue;
    const len=B.u32le(stream,at+4);
    if(len<12||at+len>end)throw damaged();
    dives.push({bytes:stream.subarray(at,at+len),fp:B.hex(stream.subarray(at+8,at+12))});
    end=at;at-=3;
  }
  return dives;
}

/* ---- the profile: a run of records, each led by a byte whose top bits say what it holds.
   Returns them as {kind, abs, slot, raw, val, body}: raw is the number as stored, val the same read as signed. */
const signed=(v,bits)=>bits?(v&(1<<(bits-1))?v-Math.pow(2,bits):v):0;
/* records that fill a whole lead byte (0xF0 to 0xFB): what, which slot, how many bytes follow */
const LONG=[['alarm',1,1],['depth',0,2],['rbt',0,1],['temp',0,2],['tank',0,2],['tank',1,2],['tank',2,2],['heart',0,1],
  ['bearing',0,2],['alarm',2,1],['apnea',0,0],['misc',0,1]];
const SHORT={0xA:'tank',0xB:'temp',0xC:'time',0xD:'heart',0xE:'alarm'};
function records(data){
  const out=[];let o=HEADER;
  while(o<data.length){
    const lead=data[o++];
    if(lead<0x80){out.push({kind:'depth',abs:false,val:signed(lead&0x7F,7)});continue}
    if(lead<0xA0){out.push({kind:'rbt',abs:false,val:signed(lead&0x1F,5)});continue}
    if(lead<0xF0){
      const kind=SHORT[lead>>4],raw=lead&15;
      /* the time and alarm nibbles are plain numbers; the rest are small steps up or down */
      out.push({kind,abs:kind==='time'||kind==='alarm',slot:0,raw,val:signed(raw,4)});continue;
    }
    const def=LONG[lead&15];
    if(!def)throw damaged();
    const[kind,slot,extra]=def;
    if(o+extra>data.length)throw damaged();
    let raw=0;for(let i=0;i<extra;i++)raw=raw<<8|data[o++];
    const rec={kind,abs:true,slot,raw,val:signed(raw,extra*8)};
    if(kind==='apnea'){if(o+8>data.length)throw damaged();o+=8}
    if(kind==='misc'){
      /* a block of raw-1 further bytes; its first byte says what it is */
      if(raw<1||o+raw-1>data.length)throw damaged();
      rec.body=data.subarray(o,o+raw-1);o+=raw-1;
    }
    out.push(rec);
  }
  return out;
}

/* ---- one dive's bytes -> a dive for Slate */
function parse(bytes,info){
  if(bytes.length<HEADER)throw damaged();
  const settings=B.u32le(bytes,AT.settings);
  /* a freedive has the gauge bit set as well, so it is looked at first */
  const free=!!(settings&FREEDIVE),gauge=!!(settings&GAUGE),salt=!!(settings&SALT);
  const density=salt?1025:1000;
  const round=(v,k)=>Math.round(v*k)/k;
  const recs=records(bytes);

  /* Gases and tanks are not in the header: each is described by a block inside the profile, numbered 32 to 41. They are
     gathered first so that a switch can be matched to its gas wherever the block sits. */
  const gases=[],tanks=[];
  for(const r of recs){
    if(r.kind!=='misc'||!r.body.length)continue;
    const what=r.body[0];
    if(what<32||what>41)continue;
    if(r.raw<16)throw damaged();
    const id=what-32,o2=B.u16le(r.body,1),he=B.u16le(r.body,3),p0=B.u16le(r.body,5),p1=B.u16le(r.body,7);
    let mix=-1;
    if(o2||he){
      mix=gases.findIndex(g=>g.id===id);
      if(mix<0){if(gases.length>=MAXGASES)throw damaged();mix=gases.push({id,o2,he})-1}
    }
    if((p0||p1)&&p0!==0xFFFF&&p1!==0xFFFF&&!tanks.some(t=>t.id===id)){
      if(tanks.length>=MAXGASES)throw damaged();
      const t={id,p0:round(p0/128,10),p1:round(p1/128,10)};if(mix>=0)t.gas=mix;
      tanks.push(t);
    }
  }

  /* Then the samples. Records only change the running values; a depth record (or a time record, which stands for several
     samples with nothing new) closes a sample. */
  const samples=[],step=free?1:4;
  let t=0,depth=0,zero=null,temp=0,press=0,tank=0,gas=0,shown=0;
  let hasDepth=false,hasTemp=false,hasPress=false;
  for(const r of recs){
    let done=0;
    switch(r.kind){
      case'depth':
        if(r.abs){depth=r.raw;if(zero===null)zero=depth;hasDepth=true}else depth+=r.val;
        done=1;break;
      case'temp':if(r.abs){temp=r.val;hasTemp=true}else temp+=r.val;break;
      case'tank':
        /* a full reading names its tank in the top four bits, and breathing from a tank means breathing its gas */
        if(r.abs){tank=r.raw>>12;press=r.raw&0xFFF;gas=tank;hasPress=true}else press+=r.val;
        break;
      case'alarm':
        if(r.slot===1)gas=(r.raw&0x60)>>5;
        else if(r.slot===2)gas=r.raw>>4;
        break;
      case'time':done=r.raw;break;
      default:break;   // remaining bottom time, heart rate, bearing, and freediving blocks are not kept
    }
    for(;done>0;done--,t+=step){
      if(!hasDepth)continue;
      const s={t,d:round((depth-zero)*20/density,100)};
      if(hasTemp)s.temp=round(temp/2.5,10);
      if(hasPress&&tanks.length&&tanks[0].id===tank)s.p=round(press/4,100);
      const now=gases.findIndex(g=>g.id===gas);
      if(now>=0&&now!==shown){s.gas=now;shown=now}
      samples.push(s);
    }
  }

  /* the clock is kept in UTC with the offset to local time beside it, in quarter hours */
  const zone=bytes[AT.zone]<<24>>24;
  const dive={
    fp:B.hex(bytes.subarray(8,12)),
    start:B.stampUnix(Y2K+Math.floor(B.u32le(bytes,AT.stamp)/2)+zone*900),
    duration:B.u16le(bytes,AT.minutes)*60,
    maxDepth:round(B.u16le(bytes,AT.maxDepth)*10/density,100),
    tMin:B.i16le(bytes,AT.tMin)/10,
    mode:free?'free':gauge?'gauge':gases.some(g=>g.he>0)?'oc-tec':'oc-rec',
    water:salt?'salt':'fresh',
    samples
  };
  if(gases.length)dive.gases=gases.map(g=>({o2:g.o2,he:g.he}));
  if(tanks.length)dive.tanks=tanks.map(x=>({p0:x.p0,p1:x.p1}));
  if(info&&info.serial)dive.serial=info.serial;
  if(info&&info.fw)dive.fw=info.fw;
  return dive;
}

/* ---- the whole download */
async function download(io,ctx){
  io.purge();
  ctx.progress('Asking the dive computer what it is…');
  const model=(await ask(io,CMD.model,null,1))[0];
  const hardware=(await ask(io,CMD.hardware,null,1))[0];
  const software=(await ask(io,CMD.software,null,1))[0];
  const serial=String(B.u32le(await ask(io,CMD.serial,null,4),0));
  const clock=B.u32le(await ask(io,CMD.clock,null,4),0);
  ctx.log('Scubapro model 0x'+model.toString(16)+', hardware '+hardware+', software 0x'+software.toString(16)+', serial '+serial+', clock '+clock);
  if(!MODELS[model])throw new Error('This Scubapro model is not supported yet.');
  const info={serial,fw:String(B.bcd(software))};

  /* The computer can be asked for only what is newer than a given dive. That is worth doing, since the whole memory can take
     minutes, but only while the dive remembered from last time is still in the logbook: if it has been deleted, everything
     is fetched again so nothing older is lost. */
  const key='newest:'+serial;
  let since=0;
  const last=ctx.get?await ctx.get(key):null;
  if(last&&/^[0-9a-f]{8}$/.test(last)&&ctx.known(last)){since=B.u32le(B.unhex(last),0);ctx.log('Asking only for dives after '+last)}

  const params=[since&255,since>>>8&255,since>>>16&255,since>>>24&255,0x10,0x27,0,0];
  const length=B.u32le(await ask(io,CMD.size,params,4),0);
  ctx.log('Log size: '+length+' bytes');
  if(!length){ctx.progress('No new dives.');return}

  const total=B.u32le(await ask(io,CMD.data,params,4),0);
  if(total!==length+4)throw odd();
  let pct=-1;
  const stream=await receive(io,length,got=>{
    if(ctx.cancelled())return false;
    const p=Math.floor(got*100/length);
    if(p!==pct){pct=p;ctx.progress('Downloading the logbook… '+p+'%')}
  });
  if(!stream)return;

  const dives=split(stream);
  ctx.log('Dives in the log: '+dives.length);
  for(let i=0;i<dives.length;i++){
    if(ctx.cancelled())return;
    if(ctx.known(dives[i].fp))break;
    ctx.progress('Reading dive '+(i+1)+' of '+dives.length+'…');
    ctx.dive(parse(dives[i].bytes,info));
  }
  if(dives.length&&ctx.set)await ctx.set(key,dives[0].fp);
}

function match(dev){const n=String(dev.name||'').toLowerCase();return Object.prototype.hasOwnProperty.call(NAMES,n)?NAMES[n]:null}

DC.register({
  id:'scubapro',
  brand:'Scubapro',
  models:['G2','G2 Console','G2 TEK','G2 HUD','G3','Aladin A1','Aladin A2','Aladin Sport Matrix','Aladin H Matrix','Luna 2.0','Luna 2.0 AI'],
  match,
  download
});

if(typeof module!=='undefined')module.exports={match,download,parse,split,records,MODELS,CMD,HEADER};
})(typeof window!=='undefined'?window:globalThis);
