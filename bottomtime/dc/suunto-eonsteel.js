/* Suunto EON Steel, EON Steel Black, EON Core, and D5 over Bluetooth LE.

   These computers hold a small file system. Each dive is one file in the folder "0:/dives", named after the moment the dive
   started (seconds since 1970 on the computer's own clock, in hex) with ".LOG" on the end. We list the folder, then open and
   read the files, newest first.

   On the wire every command and every answer is one frame: a 12-byte header (command, session number, sequence number,
   length), the payload, and a CRC-32. Frames are delimited and escaped the HDLC way and cut into 20-byte Bluetooth packets.

   A dive file describes itself. It is a run of entries; each entry first declares a numbered type (a path such as
   "sml.DeviceLog.Samples.Sample.Depth" plus a format such as "uint16"), or a group of earlier types laid end to end, and is
   followed by records that each name a type and carry its bytes. Nothing below assumes which number means what: the paths
   decide. */
(function(root){
'use strict';
const DC=root.SlateDC||require('./core.js');
const B=DC.B,C=DC.C;

const MODELS=[['EON Steel Black','EON Steel Black'],['EON Steel','EON Steel'],['EON Core','EON Core'],['Suunto D5','D5']];
function match(dev){
  const n=String(dev&&dev.name||'').toLowerCase();
  for(const[prefix,model]of MODELS)if(n.startsWith(prefix.toLowerCase()))return model;
  return null;
}

/* ---- framing */
const FLAG=0x7E,ESCAPE=0x7D,FLIP=0x20,CHUNK=20;
const HEADER=12,CRC=4,MAX_PAYLOAD=2048;
const CMD={init:0x0000,fileOpen:0x0010,fileRead:0x0110,fileClose:0x0510,fileStat:0x0710,dirOpen:0x0810,dirRead:0x0910,dirClose:0x0A10};
const DIVES='0:/dives';
const UNEXPECTED='The dive computer sent something unexpected.';
const GARBLED='The data from the dive computer was garbled. Please try again.';

/* a frame as it goes out: both ends marked, and any marker or escape byte inside replaced by an escape and the byte altered */
function frame(body){
  const out=[FLAG];
  for(const x of body){if(x===FLAG||x===ESCAPE)out.push(ESCAPE,x^FLIP);else out.push(x)}
  out.push(FLAG);
  return Uint8Array.from(out);
}
/* takes packets as they arrive and gives back whole frames, with the escaping undone */
class Deframer{
  constructor(){this.open=false;this.esc=false;this.buf=[];this.left=null}
  /* feeds bytes; returns a finished frame or null. Bytes after the end of a frame are kept for the next call. */
  push(bytes){
    for(let i=0;i<bytes.length;i++){
      const x=bytes[i];
      if(x===FLAG){
        if(this.esc)throw new Error(GARBLED);
        if(this.open){const f=Uint8Array.from(this.buf);this.buf=[];this.open=false;this.left=bytes.subarray(i+1);return f}
        this.open=true;continue;
      }
      if(!this.open)continue;
      if(x===ESCAPE){if(this.esc)throw new Error(GARBLED);this.esc=true;continue}
      this.buf.push(this.esc?x^FLIP:x);this.esc=false;
      if(this.buf.length>HEADER+MAX_PAYLOAD+CRC)throw new Error(GARBLED);
    }
    this.left=null;return null;
  }
}

function put16(a,o,v){a[o]=v&255;a[o+1]=v>>>8&255}
function put32(a,o,v){a[o]=v&255;a[o+1]=v>>>8&255;a[o+2]=v>>>16&255;a[o+3]=v>>>24&255}
function command(cmd,session,seq,data){
  const n=data?data.length:0,b=new Uint8Array(HEADER+n+CRC);
  put16(b,0,cmd);put32(b,2,session);put16(b,6,seq);put32(b,8,n);
  if(n)b.set(data,HEADER);
  put32(b,HEADER+n,C.crc32(b.subarray(0,HEADER+n)));
  return b;
}
/* a path as the computer wants it: four zero bytes, the text, and a closing zero */
function pathArg(path){const t=B.bytes(path),a=new Uint8Array(4+t.length+1);a.set(t,4);return a}

class Link{
  constructor(io){this.io=io;this.session=1;this.seq=0;this.rx=new Deframer();this.pending=null}
  async receive(){
    for(;;){
      const bytes=this.pending&&this.pending.length?this.pending:await this.io.read(5000);
      this.pending=null;
      const f=this.rx.push(bytes);
      if(f){this.pending=this.rx.left;return f}
    }
  }
  /* one command and its answer; returns the answer's payload */
  async ask(cmd,data){
    const out=frame(command(cmd,this.session,this.seq,data));
    for(let o=0;o<out.length;o+=CHUNK)await this.io.write(out.subarray(o,Math.min(out.length,o+CHUNK)));
    const f=await this.receive();
    if(f.length<CRC)throw new Error(UNEXPECTED);
    const n=f.length-CRC;
    if(B.u32le(f,n)!==C.crc32(f.subarray(0,n)))throw new Error(GARBLED);
    if(n<HEADER)throw new Error(UNEXPECTED);
    const reply=B.u16le(f,0),session=B.u32le(f,2),seq=B.u16le(f,6),len=B.u32le(f,8);
    /* the answer to the opening command carries the session number to use from then on, so it cannot be checked itself */
    if(cmd!==CMD.init&&(reply!==cmd||session!==((this.session+5)>>>0)))throw new Error(UNEXPECTED);
    if(seq!==this.seq||len!==n-HEADER||len>MAX_PAYLOAD)throw new Error(UNEXPECTED);
    if(cmd===CMD.init)this.session=((session&0xFFFF0000)|5)>>>0;
    this.seq=(this.seq+1)&0xFFFF;
    return f.subarray(HEADER,n);
  }
  async listDives(){
    await this.ask(CMD.dirOpen,pathArg(DIVES));
    const names=[];
    for(;;){
      const r=await this.ask(CMD.dirRead);
      if(r.length<8)throw new Error(UNEXPECTED);
      const last=B.u32le(r,4);
      let o=8;
      while(r.length-o>8){
        const type=B.u32le(r,o),n=B.u32le(r,o+4);
        if(o+8+n+1>r.length||r[o+8+n]!==0)break;
        const name=String.fromCharCode(...r.subarray(o+8,o+8+n));
        if(type===1)names.push(name);            /* 1 is a file, 2 a folder */
        o+=8+n+1;
      }
      if(last)break;
    }
    await this.ask(CMD.dirClose);
    return names;
  }
  async readFile(path,onBytes){
    await this.ask(CMD.fileOpen,pathArg(path));
    const st=await this.ask(CMD.fileStat);
    if(st.length<8)throw new Error(UNEXPECTED);
    let left=B.u32le(st,4);const total=left,parts=[];
    /* the first number in a read request is only a tag the computer hands back; it reads on from where it stopped */
    const TAG=1234,req=new Uint8Array(8);
    while(left>0){
      put32(req,0,TAG);put32(req,4,Math.min(left,1024));
      const r=await this.ask(CMD.fileRead,req);
      if(r.length<8||B.u32le(r,0)!==TAG)throw new Error(UNEXPECTED);
      let got=B.u32le(r,4);
      if(!got)break;
      if(r.length<8+got)throw new Error(UNEXPECTED);
      if(got>left)got=left;
      parts.push(r.slice(8,8+got));left-=got;
      if(onBytes)onBytes(total-left,total);
    }
    await this.ask(CMD.fileClose);
    return B.cat(...parts);
  }
}

/* ---- the log format */
const SAMPLES='sml.DeviceLog.Samples',HEAD='sml.DeviceLog.Header.',DIVING=HEAD+'Diving.',GASES=DIVING+'Gases';
/* what each sample path means to us and how many bytes it takes. `skip` ones are read past. */
const FIELD={
  'Depth':['depth',2],'Temperature':['temp',2],'NoDecTime':['ndl',2],'Ceiling':['ceiling',2],'TimeToSurface':['tts',2],
  'Heading':['skip',2],'DeviceInternalAbsPressure':['skip',2],'GasTime':['skip',2],'Ventilation':['skip',2],
  'Cylinders+Cylinder.GasNumber':['tank',1],'Cylinders.Cylinder.Pressure':['pressure',2],
  'Events+State.Type':['skip',1],'Events.State.Active':['skip',1],'Events+Notify.Type':['skip',1],'Events.Notify.Active':['skip',1],
  'Events+Warning.Type':['skip',1],'Events.Warning.Active':['skip',1],'Events+Alarm.Type':['skip',1],'Events.Alarm.Active':['skip',1],
  'Events.Bookmark.Name':['skip',2],'Events.GasSwitch.GasNumber':['switch',2],
  'Events.SetPoint.Type':['skip',1],'Events.Events.SetPoint.PO2':['skip',4],'Events.SetPoint.Automatic':['skip',1]
};
function sampleField(path){
  if(!path.startsWith(SAMPLES))return null;
  const rest=path.slice(SAMPLES.length);
  if(rest==='+Sample.Time')return['time',2];
  if(!rest.startsWith('.Sample.'))return null;
  return FIELD[rest.slice(8)]||null;
}
/* how many bytes a value of this format takes; 0 when it varies (text) or is not said */
function formatSize(fmt){
  if(!fmt)return 0;
  if(fmt.startsWith('bool')||fmt.startsWith('enum'))return 1;
  if(fmt.startsWith('utf8'))return 0;
  const m=/\d+/.exec(fmt);
  return m?Math.floor(parseInt(m[0],10)/8):0;
}
/* the label an "enum:0=Off,1=Primary,…" format gives a value */
function enumLabel(fmt,value){
  if(!fmt||!fmt.startsWith('enum:'))return null;
  for(const part of fmt.slice(5).split(',')){
    const m=/^\s*(\d+)=(.*)$/.exec(part);
    if(m&&parseInt(m[1],10)===value)return m[2];
  }
  return null;
}
const MAX_TYPES=512,MAX_GROUP=15,MAX_GASES=16;
/* reads one type declaration: lines of "<PTH>path", "<GRP>1,2,3", "<FRM>format", "<MOD>…" */
function declare(types,id,text){
  const t={path:null,format:null,size:0,fields:[]};
  let group=false;
  for(const line of text.split('\n')){
    if(!line)continue;
    if(line.length<5||line[0]!=='<'||line[4]!=='>')return;
    const v=line.slice(5);
    if(line[1]==='P'){t.path=v;group=false}
    else if(line[1]==='G'){t.path=v;group=true}
    else if(line[1]==='F')t.format=v;
    else if(line[1]!=='M')return;
  }
  if(id>=MAX_TYPES||t.path==null)return;
  if(group||/^\d/.test(t.path)){
    /* a group lays earlier sample types end to end; it is usable up to the first member we cannot place */
    for(const part of t.path.split(',')){
      if(!/^\d+$/.test(part))break;
      const m=types.get(parseInt(part,10));
      if(!m||!m.size||m.fields.length!==1||t.fields.length>=MAX_GROUP)break;
      t.fields.push(m.fields[0]);t.size+=m.size;
    }
  }else{
    t.size=formatSize(t.format);
    const f=sampleField(t.path);
    if(f)t.fields.push(f);
  }
  types.set(id,t);
}
/* walks a dive file, calling visit(type, bytes) for every record whose type has been declared */
function walk(file,visit){
  if(file.length<8||B.ascii(file.subarray(0,4))!=='SBEM')throw new Error('A dive on the computer could not be read.');
  const types=new Map(),end=file.length;
  let p=8;
  while(end-p>4){
    if(file[p]!==0)break;
    let n=file[p+1],q=p+2;
    if(n===0xFF){n=B.u32le(file,q);q+=4}
    if(n<3||q+n>end||file[q+2]!==0x3C)break;
    const id=B.u16le(file,q);
    let text='';
    for(let i=q+2;i<q+n&&file[i];i++)text+=String.fromCharCode(file[i]);
    declare(types,id,text);
    p=q+n;
    /* records follow until a zero byte, which opens the next declaration */
    while(p<end&&file[p]){
      let type=file[p++];
      if(type===0xFF){type=B.u16le(file,p);p+=2}
      let len=file[p++];
      if(len===0xFF){len=B.u32le(file,p);p+=4}
      if(!(p<=end))break;
      const t=types.get(type);
      if(t)visit(t,file.subarray(p,Math.min(end,p+len)));
      p+=len;
    }
  }
}
const f32=(a,o)=>new DataView(a.buffer,a.byteOffset+o,4).getFloat32(0,true);
const text=a=>{let s='';for(const x of a){if(!x)break;s+=String.fromCharCode(x)}return s};
const round=(v,k)=>Math.round(v*k)/k;

/* turns one dive file into a dive. `unix` is the start time from the file's name. */
function parseDive(file,unix,log){
  const gasList=[],samples=[];
  let ms=0,maxDepth=0,avg=null,surfP=null,modeName=null,decoMs=0,inDeco=false;
  let cur=null,tank=0,pendingGas=null;
  const seen=new Map();                  /* tank number -> [first, last] pressure */

  function header(t,d){
    const p=t.path;
    if(!p.startsWith(HEAD))return;
    if(p.startsWith(GASES)){
      const what=p.slice(GASES.length),g=gasList[gasList.length-1];
      if(what==='+Gas.State'){
        if(d.length<1||gasList.length>=MAX_GASES)return;
        gasList.push({state:enumLabel(t.format,d[0]),o2:0,he:0,vol:0});
      }else if(!g)return;
      else if(what==='.Gas.Oxygen'&&d.length>=1)g.o2=d[0];
      else if(what==='.Gas.Helium'&&d.length>=1)g.he=d[0];
      else if(what==='.Gas.TankSize'&&d.length>=4)g.vol=f32(d,0);
      return;
    }
    if(p===HEAD+'Depth.Max'&&d.length>=4){const v=f32(d,0);if(v>maxDepth)maxDepth=v}
    else if(p===HEAD+'Depth.Avg'&&d.length>=4)avg=f32(d,0);
    else if(p===DIVING+'SurfacePressure'&&d.length>=4)surfP=B.u32le(d,0)/100000;      /* pascals */
    else if(p===DIVING+'DiveMode')modeName=text(d);
  }
  function record(t,d){
    let o=0,ndl=-1,tts=0,ceiling=0,deco=false;
    for(const[kind,size]of t.fields){
      if(o+size>d.length)break;
      const u=size===2?B.u16le(d,o):d[o];
      if(kind==='time'){
        if(inDeco)decoMs+=u;
        ms+=u;cur={t:round(ms/1000,10)};samples.push(cur);
        if(pendingGas!=null){cur.gasNo=pendingGas;pendingGas=null}
      }else if(kind==='depth'){
        if(u!==0xFFFF){const m=u/100;if(m>maxDepth)maxDepth=m;if(cur)cur.d=m}
      }else if(kind==='temp'){
        const v=B.i16le(d,o);if(v>-3000&&cur)cur.temp=v/10;
      }else if(kind==='ndl'){ndl=B.i16le(d,o);deco=true}
      else if(kind==='tts'){if(u!==0xFFFF)tts=u;deco=true}
      else if(kind==='ceiling'){if(u!==0xFFFF)ceiling=u/100;deco=true}
      else if(kind==='tank')tank=u;
      else if(kind==='pressure'){
        if(u!==0xFFFF){
          const k=Math.max(0,tank-1),bar=u/100,s=seen.get(k);
          if(s)s[1]=bar;else seen.set(k,[bar,bar]);
          if(cur){if(!cur.tp)cur.tp={};cur.tp[k]=bar}
        }
      }else if(kind==='switch'){if(cur)cur.gasNo=u;else pendingGas=u}
      o+=size;
    }
    /* no no-stop time left, and a ceiling or an ascent time given: the diver owes decompression */
    if(deco){inDeco=ndl<0&&(tts>0||ceiling>0);if(cur)cur.deco=inDeco}
  }
  walk(file,(t,d)=>{if(t.fields.length)record(t,d);else header(t,d)});

  /* gases that were switched off are left out unless the log shows them in use */
  const used=new Set();
  for(const s of samples)if(s.gasNo>=1&&s.gasNo<=gasList.length)used.add(s.gasNo-1);
  const index=new Map(),gases=[],tanks=[];
  let firstTank=-1;
  gasList.forEach((g,i)=>{
    const off=g.state!=null&&/^(off|none)$/i.test(g.state);
    if(off&&!used.has(i)&&!seen.has(i))return;
    index.set(i,gases.length);gases.push({o2:g.o2,he:g.he});
    const pr=seen.get(i);
    /* the size is read as litres; a value under one can only be cubic metres */
    const vol=g.vol>0&&isFinite(g.vol)?round(g.vol<1?g.vol*1000:g.vol,100):0;
    if(pr||vol){const tk={};if(pr){tk.p0=pr[0];tk.p1=pr[1]}if(vol)tk.vol=vol;tanks.push(tk);if(pr&&firstTank<0)firstTank=i}
  });
  /* pressures for a tank the gas list does not mention */
  if(firstTank<0&&seen.size){firstTank=Math.min(...seen.keys());const pr=seen.get(firstTank);tanks.unshift({p0:pr[0],p1:pr[1]})}

  let tMin=null;
  const out=[];
  for(const s of samples){
    const r={t:s.t,d:s.d==null?0:s.d};
    if(s.temp!=null){r.temp=s.temp;if(tMin==null||s.temp<tMin)tMin=s.temp}
    if(s.tp&&s.tp[firstTank]!=null)r.p=s.tp[firstTank];
    if(s.gasNo!=null&&index.has(s.gasNo-1))r.gas=index.get(s.gasNo-1);
    if(s.deco!=null)r.deco=s.deco;
    out.push(r);
  }

  let mode='oc-rec';
  const m=(modeName||'').toLowerCase();
  if(m.startsWith('ccr'))mode='ccr';
  else if(m.startsWith('gauge'))mode='gauge';
  else if(m.startsWith('free'))mode='free';
  else if(m.startsWith('trimix')||gases.some(g=>g.he>0))mode='oc-tec';
  else if(!(m.startsWith('air')||m.startsWith('nitrox'))&&log)log('Dive mode not recognised: "'+(modeName||'')+'"');

  const fp=new Uint8Array(4);put32(fp,0,unix);
  const dive={fp:B.hex(fp),start:B.stampUnix(unix),duration:Math.floor(ms/1000),maxDepth:round(maxDepth,100),mode,samples:out};
  if(avg!=null&&isFinite(avg)&&avg>0&&avg<=maxDepth+0.01)dive.avgDepth=round(avg,100);
  if(tMin!=null)dive.tMin=tMin;
  if(surfP!=null&&surfP>0)dive.surfP=round(surfP,1000);
  if(gases.length)dive.gases=gases;
  if(tanks.length)dive.tanks=tanks;
  dive.decoSec=Math.round(decoMs/1000);
  return dive;
}

/* ---- the download */
async function download(io,ctx){
  const link=new Link(io);
  io.purge();
  ctx.progress('Connecting…');
  const info=await link.ask(CMD.init,Uint8Array.from([0x02,0x00,0x2A,0x00]));
  /* the answer holds the serial number as text and the firmware version as four bytes */
  const serial=info.length>=0x20?B.ascii(info.subarray(0x10,0x20)):'';
  const fw=info.length>=0x24?info[0x20]+'.'+info[0x21]+'.'+info[0x22]:'';
  ctx.log('Suunto '+ctx.model+', serial '+(serial||'?')+', firmware '+(fw||'?'));

  ctx.progress('Reading the list of dives…');
  const files=[];
  for(const name of await link.listDives()){
    const m=/^([0-9a-f]{1,8})\.log$/i.exec(name);
    if(m)files.push({name,unix:parseInt(m[1],16)});else ctx.log('Skipped a file that is not a dive: '+name);
  }
  /* the name is the start time, so the largest is the newest */
  files.sort((a,b)=>b.unix-a.unix);
  ctx.log(files.length+' dives on the computer');

  let n=0;
  for(const f of files){
    if(ctx.cancelled())break;
    const fp=new Uint8Array(4);put32(fp,0,f.unix);
    if(ctx.known(B.hex(fp)))break;
    n++;
    const label='Downloading dive '+n+' of '+files.length+'…';
    ctx.progress(label);
    const data=await link.readFile(DIVES+'/'+f.name,(got,total)=>{if(total>4096)ctx.progress(label+' '+Math.floor(got*100/total)+'%')});
    const dive=parseDive(data,f.unix,t=>ctx.log(t));
    if(serial)dive.serial=serial;
    if(fw)dive.fw=fw;
    ctx.dive(dive);
  }
}

DC.register({id:'suunto-eonsteel',brand:'Suunto',models:['EON Steel','EON Steel Black','EON Core','D5'],match,download});

if(typeof module!=='undefined')module.exports={match,download,parseDive,frame,Deframer,command,CMD,DIVES};
})(typeof window!=='undefined'?window:globalThis);
