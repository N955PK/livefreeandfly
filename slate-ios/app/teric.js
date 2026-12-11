/* Shearwater dive computers over Bluetooth LE: Teric, Perdix, Perdix AI, Perdix 2, Petrel 2, Petrel 3, Peregrine, Tern, and NERD 2
   all speak the same protocol and keep their logs in the same format.
   The protocol is the one the Shearwater apps and libdivecomputer speak: SLIP-framed requests, cut into 20-byte Bluetooth packets
   that each begin with [number of packets, packet number]; reads and a download service on top (ISO 14229 style).
   This file knows nothing about Bluetooth itself. The caller gives it  io.write(Uint8Array) -> Promise  and calls  link.feed(Uint8Array)
   with every packet the dive computer sends, so the same code runs against the phone's radio or against a simulated watch in a test. */
(function(root){
'use strict';
const END=0xC0,ESC=0xDB,ESC_END=0xDC,ESC_ESC=0xDD,MTU=20;
const MANIFEST_ADDR=0xE0000000,MANIFEST_SIZE=0x600,RECORD_SIZE=0x20,RECORD_COUNT=MANIFEST_SIZE/RECORD_SIZE,DIVE_SIZE=0xFFFFFF;
const ID={serial:0x8010,firmware:0x8011,logbook:0x8021,hardware:0x8050,model:0x8060};
const MODELS={2:'Predator',3:'Petrel',4:'NERD',5:'Perdix',6:'Perdix AI',7:'NERD 2',8:'Teric',9:'Peregrine',10:'Petrel 3',11:'Perdix 2',12:'Tern'};
const SERVICE='fe25c237-0ece-443c-b0aa-e02033e7029d';

/* ---- framing */
function slipChunks(payload){
  let count=1;for(const c of payload)count+=(c===END||c===ESC)?2:1;
  const frames=Math.ceil(count/MTU),out=[];let idx=0,buf=[frames,0];
  const push=b=>{buf.push(b);if(buf.length>=MTU){out.push(Uint8Array.from(buf));idx++;buf=[frames,idx]}};
  for(const c of payload){if(c===END||c===ESC){push(ESC);push(c===END?ESC_END:ESC_ESC)}else push(c)}
  buf.push(END);out.push(Uint8Array.from(buf));return out;
}
class SlipReader{
  constructor(onMessage){this.msg=[];this.esc=false;this.on=onMessage}
  feed(pkt){
    if(pkt.length<2)return;
    for(let i=2;i<pkt.length;i++){
      let c=pkt[i];
      if(c===END){if(this.msg.length){const m=Uint8Array.from(this.msg);this.msg=[];this.esc=false;this.on(m)}continue}
      if(c===ESC){this.esc=true;continue}
      if(this.esc){this.esc=false;if(c===ESC_END)c=END;else if(c===ESC_ESC)c=ESC}
      this.msg.push(c);
    }
  }
}

/* ---- compression of a download: nine-bit values (a literal byte, or a run of zeros), then each 32-byte block xor'd with the one before */
function lreInto(data,out){
  if((data.length*8)%9)throw new Error('The dive computer sent a block of the wrong size.');
  const nbits=data.length*8;let off=0;
  while(off+9<=nbits){
    const byte=off>>3,bit=off&7,hi=data[byte]<<8|(data[byte+1]||0),v=(hi>>(16-(bit+9)))&0x1FF;
    if(v&0x100)out.push(v&0xFF);
    else if(v===0)return true;
    else for(let k=0;k<v;k++)out.push(0);
    off+=9;
  }
  return false;
}
function unxor(a){for(let i=32;i<a.length;i++)a[i]^=a[i-32];return a}

class TericLink{
  constructor(io,opt={}){
    this.io=io;this.timeout=opt.timeout||5000;this.log=opt.log||(()=>{});this.queue=[];this.wait=null;this.dead=null;
    this.reader=new SlipReader(m=>{if(this.wait){const w=this.wait;this.wait=null;clearTimeout(w.t);w.ok(m)}else this.queue.push(m)});
  }
  feed(pkt){this.reader.feed(pkt)}
  fail(err){this.dead=err;if(this.wait){const w=this.wait;this.wait=null;clearTimeout(w.t);w.no(err)}}
  recv(){
    if(this.dead)return Promise.reject(this.dead);
    if(this.queue.length)return Promise.resolve(this.queue.shift());
    return new Promise((ok,no)=>{this.wait={ok,no,t:setTimeout(()=>{this.wait=null;no(new Error('The dive computer stopped answering.'))},this.timeout)}});
  }
  async transfer(payload,answer=true){
    if(payload.length>254)throw new Error('Request too long.');
    this.queue.length=0;
    const pkt=new Uint8Array(4+payload.length);pkt[0]=0xFF;pkt[1]=0x01;pkt[2]=payload.length+1;pkt[3]=0;pkt.set(payload,4);
    for(const c of slipChunks(pkt))await this.io.write(c);
    if(!answer)return null;
    const r=await this.recv();
    if(r.length<4||r[0]!==0x01||r[1]!==0xFF||r[3]!==0x00||r[2]<1||r[2]-1+4!==r.length)throw new Error('The dive computer sent something unexpected.');
    return r.subarray(4);
  }
  async rdbi(id){
    const r=await this.transfer(Uint8Array.of(0x22,id>>8,id&255));
    if(r.length>=3&&r[0]===0x7F&&r[1]===0x22)throw new Error('The dive computer does not offer that (code '+r[2]+').');
    if(r.length<3||r[0]!==0x62||r[1]!==(id>>8)||r[2]!==(id&255))throw new Error('The dive computer sent something unexpected.');
    return r.subarray(3);
  }
  async download(address,size,compressed,progress){
    const init=Uint8Array.of(0x35,compressed?0x10:0,0x34,address>>>24&255,address>>>16&255,address>>>8&255,address&255,size>>>16&255,size>>>8&255,size&255);
    const r=await this.transfer(init);
    if(r.length<2||r[0]!==0x75)throw new Error('The dive computer refused the download.');
    const n=r[1]>>4;if(n>4||r.length<n+2)throw new Error('The dive computer sent something unexpected.');
    let max=0;for(let i=0;i<n;i++)max=max*256+r[2+i];
    if(max>254)throw new Error('The dive computer sent something unexpected.');
    const out=[];let got=0,done=false,block=1;
    while(got<size&&!done){
      const b=await this.transfer(Uint8Array.of(0x36,block&255));
      if(b.length<2||b[0]!==0x76||b[1]!==(block&255))throw new Error('The dive computer sent something unexpected.');
      const body=b.subarray(2);if(got+body.length>size)throw new Error('The dive computer sent too much.');
      if(compressed){if(lreInto(body,out))done=true}else for(const x of body)out.push(x);
      got+=body.length;block++;if(progress)progress(got);
    }
    const q=await this.transfer(Uint8Array.of(0x37));
    if(q.length!==2||q[0]!==0x77||q[1]!==0)throw new Error('The dive computer did not close the download.');
    const a=Uint8Array.from(out);return compressed?unxor(a):a;
  }
  async identify(){
    const s=await this.rdbi(ID.serial),f=await this.rdbi(ID.firmware),m=await this.rdbi(ID.model),l=await this.rdbi(ID.logbook);
    const ascii=a=>String.fromCharCode(...a).replace(/[^\x20-\x7E]/g,'').trim();
    const base=l.length>=5?((l[1]<<24|l[2]<<16|l[3]<<8|l[4])>>>0):0;
    return{serial:ascii(s),firmware:ascii(f),model:m[0],modelName:MODELS[m[0]]||'Shearwater',base:base===0x80000000||base===0x90000000?base:0xC0000000,logbook:base};   // where the logs are read from; the computer says which
  }
  /* every dive the watch holds: its start (seconds on the watch's clock), where it lives, and whether it is deleted */
  async manifest(){
    const out=[];
    for(;;){
      const m=await this.download(MANIFEST_ADDR,MANIFEST_SIZE,false);
      let count=0;
      for(let o=0;o+RECORD_SIZE<=m.length;o+=RECORD_SIZE){
        const head=m[o]<<8|m[o+1];
        if(head===0x5A23){count++;continue}
        if(head!==0xA5C4)break;
        out.push({ticks:(m[o+4]<<24|m[o+5]<<16|m[o+6]<<8|m[o+7])>>>0,address:(m[o+20]<<24|m[o+21]<<16|m[o+22]<<8|m[o+23])>>>0});
        count++;
      }
      if(count!==RECORD_COUNT)break;
    }
    return out;
  }
  async dive(base,address,progress){return this.download(base+address,DIVE_SIZE,true,progress)}
  async close(){try{await this.transfer(Uint8Array.of(0x2E,0x90,0x20,0x00),false)}catch(e){}}
}

/* ---- one downloaded log, in the watch's own record format: 32-byte records, 0x10-0x1F opening, 0x01 samples, 0x20-0x2F closing, 0xFF last */
function parseDive(data){
  if(data.length<64||(data[0]<<8|data[1])===0xFFFF){const e=new Error('This log is in an older format.');e.old=true;throw e}
  const u16=(r,o)=>r[o]<<8|r[o+1],u32=(r,o)=>(r[o]<<24|r[o+1]<<16|r[o+2]<<8|r[o+3])>>>0,i32=(r,o)=>r[o]<<24|r[o+1]<<16|r[o+2]<<8|r[o+3];
  const open={},samples=[];let fin=null;
  for(let o=0;o+RECORD_SIZE<=data.length;o+=RECORD_SIZE){
    const r=data.subarray(o,o+RECORD_SIZE);let z=true;for(let i=0;i<RECORD_SIZE;i++)if(r[i]){z=false;break}
    if(z)continue;
    const t=r[0];
    if(t===0x01)samples.push(r);else if(t>=0x10&&t<=0x19)open[t-0x10]=r;else if(t===0xFF)fin=r;
  }
  const o0=open[0],o1=open[1],o3=open[3],o4=open[4],o5=open[5];
  if(!o0)throw new Error('This log has no header.');
  const logver=o4?o4[16]:0,imperial=o0[8]===1,ticks=u32(o0,12);
  let tz=0;if(fin&&fin[13]===8&&logver>=9&&o5)tz=i32(o5,26)*60+o5[30]*3600;
  let interval=10;if(o5&&logver>=9){const ms=u16(o5,23);if(ms>=1000&&ms<=60000)interval=ms/1000}
  const FT=0.3048,rows=[];
  for(const r of samples){
    let depth=u16(r,1)/10,temp=(r[14]<<24)>>24;const raw=u16(r,28),psi=(raw>>12)===0?(raw&0x0FFF)*2:null;
    if(imperial){depth*=FT;temp=(temp-32)*5/9}
    rows.push([rows.length*interval,depth,temp,r[8],r[9],psi,(r[7]||r[19])/100,(r[12]&0x10)!==0]);   // loop ppO2 in bar, and whether on open circuit
  }
  const d=new Date((ticks+tz)*1000);
  return{ticks,start:isNaN(d)?null:d.toISOString().slice(0,16),mode:logver>=8&&o4?o4[1]:1,imperial,
    gf:[o0[4],o0[5]],sal:o3?u16(o3,3):null,surf:o1?u16(o1,16):null,rows,interval,
    decoSec:interval*samples.filter(r=>u16(r,3)>0).length,
    serial:fin?u32(fin,2):null,model:fin?fin[13]:null};
}

root.TericLink=TericLink;root.Teric={TericLink,SlipReader,slipChunks,parseDive,lreInto,unxor,SERVICE,MODELS,ID};
if(typeof module!=='undefined')module.exports=root.Teric;
})(typeof window!=='undefined'?window:globalThis);
