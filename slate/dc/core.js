/* Dive computers over Bluetooth LE: what every brand's reader shares.

   A reader ("driver") is one file in this folder. It knows one family of dive computers: how to recognise one by the name it
   advertises, how to talk to it, and how to turn its logs into dives. It knows nothing about Bluetooth itself or about Slate:
   it is handed a port to exchange packets through and a context to report dives to, so the same code runs against the phone's
   radio or against a simulated computer in a test.

   The protocols and log formats were worked out with libdivecomputer (https://www.libdivecomputer.org) as the reference.

   A driver registers itself:

     SlateDC.register({
       id: 'suunto-eonsteel',            // short, unique, lower case
       brand: 'Suunto',
       models: ['EON Steel', 'D5'],      // for the list of what is supported
       match(dev) { ... },               // dev: {name, services:[uuid]} as advertised -> the model's name, or null if not ours
       gatt(services) { ... },           // optional. services: [{uuid, chars:[{uuid, props:[...]}]}] -> {service, write, notify:[uuid]}
                                         //   or {service} alone; left out, SlateDC.channel() picks the serial-style service
       async download(io, ctx) { ... }   // reads the logbook, newest dive first, calling ctx.dive() for each
     });

   The port (io):
     io.write(bytes, opt)        one Bluetooth packet out. opt: {char: uuid, response: true} for another characteristic or a confirmed write
     io.send(bytes, size)        the same, cut into packets of at most `size` bytes (default: what the link takes at once)
     io.read(ms)                 the next packet in, a Uint8Array; rejects after ms (default 5000) with a timeout
     io.readBytes(n, ms)         exactly n bytes, across packets, for the computers that treat the link as a serial line
     io.readFrom(char, ms)       the next packet from one characteristic, when several are listened to
     io.purge()                  drops everything received and not yet read
     io.sleep(ms)
     io.name, io.mtu             the advertised name; the most bytes one packet can carry (20 where unknown)
     io.getValue(char)           reads a characteristic's value once

   The context (ctx):
     ctx.model                   the model name match() gave
     ctx.known(fp)               true if a dive with this fingerprint is already in Slate: stop there, the rest are older
     ctx.dive(d)                 hands over one dive (see below)
     ctx.progress(text)          a line for the person waiting, e.g. 'Downloading dive 3 of 12…'
     ctx.log(text)               a line for the details shown when something goes wrong
     ctx.setModel(name)          the exact model, once the computer has said which it is, when the advertised name could not tell
     ctx.cancelled()             true once the person has closed the dialog: stop
     ctx.ask(text)               asks the person for something only they can give, such as the code the computer is showing;
                                 resolves to what they typed, or null if they closed the dialog
     ctx.get(key), ctx.set(key, value)   a small string remembered for this computer between sessions (an access code, say)

   A dive, in SI units:
     { fp: 'a1b2…',              // fingerprint: unique to this dive on this computer, and the same every time it is downloaded
       start: '2026-05-28T14:26',// the computer's local time
       duration: 2940,           // seconds
       maxDepth: 31.2,           // metres
       avgDepth: 14.0,           // optional
       tMin: 18.5,               // °C, optional
       mode: 'oc-rec',           // 'oc-rec' | 'oc-tec' | 'ccr' | 'gauge' | 'free'
       water: 'salt',            // 'salt' | 'fresh', optional
       surfP: 1.013,             // bar, optional
       gases: [{o2: 32, he: 0}], // optional; percent
       tanks: [{p0: 207, p1: 55, vol: 11.1}],   // optional; bar and litres
       gf: [40, 85],             // optional
       decoSec: 0,               // optional: seconds spent with a decompression obligation
       serial: '1234', fw: '2.1',// optional
       setpoint: 1.3,            // optional, rebreather dives: bar, when the log has one setpoint and not one per sample
       samples: [{t: 10, d: 3.2, temp: 19, p: 205.3, gas: 1, deco: false}, …] }
                                 // t seconds from the start, d metres; temp °C, p bar (first tank), gas (index into gases, at a
                                 // switch) and deco are all optional
     On a rebreather dive a sample may also carry po2 (the loop's ppO₂ or the setpoint, in bar) and oc (true while the diver
     is off the loop on open circuit). */
(function(root){
'use strict';
const BASE='-0000-1000-8000-00805f9b34fb';
/* services that carry a serial-style link, as the dive computers that have them advertise or offer them */
const SERIAL={
  'fe25c237-0ece-443c-b0aa-e02033e7029d':'Shearwater',
  ['0000fefb'+BASE]:'Heinrichs Weikamp (Terminal I/O)',
  '2456e1b9-26e2-8f83-e744-f34f01e9d701':'Heinrichs Weikamp (u-blox)',
  '544e326b-5b72-c6b0-1c46-41c1bc448118':'Mares BlueLink',
  '98ae7120-e62e-11e3-badd-0002a5d5c51b':'Suunto',
  'cb3c4555-d670-4670-bc20-b61dbc851e9a':'Pelagic',
  'ca7b0001-f785-4c38-b599-c7c5fbadb034':'Pelagic',
  'fdcdeaaa-295d-470e-bf15-04217b7aa0a0':'Scubapro',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e':'Nordic UART',
  '6e400001-b5a3-f393-e0a9-e50e24dc10b8':'Cressi',
  ['0000fcef'+BASE]:'Divesoft',
  '00000001-8c3b-4f2c-a59e-8c08224f3253':'Oceans',
  'a60b8e5c-b267-44d7-9764-837caf96489e':'McLean'
};
const standard=u=>u.endsWith(BASE)&&u.startsWith('0000')&&!SERIAL[u];
const can=(c,...p)=>p.some(x=>c.props.includes(x));

const drivers=[];
function register(d){if(!d||!d.id||!d.match||!d.download)throw new Error('A driver needs id, match, and download.');if(!drivers.some(x=>x.id===d.id))drivers.push(d)}
/* which driver knows this advertised device, and what it calls it */
function pick(dev){
  const d={name:String(dev.name||''),services:(dev.services||[]).map(s=>String(s).toLowerCase())};
  for(const drv of drivers){let m=null;try{m=drv.match(d)}catch(e){}if(m)return{driver:drv,model:String(m)}}
  return null;
}
/* the channel to use when a driver does not name one: a known serial-style service, or failing that the first service that is
   the maker's own, with its first characteristic that can be written and its first that notifies */
function channel(services,driver){
  const list=(services||[]).map(s=>({uuid:s.uuid.toLowerCase(),chars:(s.chars||[]).map(c=>({uuid:c.uuid.toLowerCase(),props:c.props||[]}))}));
  if(driver&&driver.gatt){const g=driver.gatt(list);if(g)return g}
  const ok=s=>s.chars.some(c=>can(c,'write','writeNoResponse'))&&s.chars.some(c=>can(c,'notify','indicate'));
  const s=list.find(x=>SERIAL[x.uuid]&&ok(x))||list.find(x=>!standard(x.uuid)&&ok(x));
  if(!s)return null;
  return{service:s.uuid,write:s.chars.find(c=>can(c,'write','writeNoResponse')).uuid,notify:[s.chars.find(c=>can(c,'notify','indicate')).uuid]};
}

/* The port a driver talks through. `out(bytes, opt)` sends one packet; the owner calls port.feed(bytes, char) with each one that
   arrives and port.fail(error) when the link is lost. */
class Port{
  constructor(out,opt={}){
    this.out=out;this.name=opt.name||'';this.mtu=opt.mtu||20;this.getter=opt.getValue||null;
    this.q=[];this.waiters=[];this.dead=null;this.rest=null;this.trace=opt.trace||null;
  }
  feed(bytes,char){
    if(this.trace)this.trace('<',bytes,char);
    const i=this.waiters.findIndex(w=>!w.char||w.char===char);
    if(i>=0){const w=this.waiters.splice(i,1)[0];clearTimeout(w.timer);w.ok(bytes)}else this.q.push({bytes,char});
  }
  fail(err){this.dead=err instanceof Error?err:new Error(String(err));this.waiters.splice(0).forEach(w=>{clearTimeout(w.timer);w.no(this.dead)})}
  async write(bytes,opt){
    if(this.dead)throw this.dead;
    const b=bytes instanceof Uint8Array?bytes:Uint8Array.from(bytes);
    if(this.trace)this.trace('>',b,opt&&opt.char);
    await this.out(b,opt||{});
  }
  async send(bytes,size){
    const b=bytes instanceof Uint8Array?bytes:Uint8Array.from(bytes),n=size||this.mtu||20;
    for(let o=0;o<b.length;o+=n)await this.write(b.subarray(o,Math.min(b.length,o+n)));
  }
  _next(char,ms){
    if(this.dead)return Promise.reject(this.dead);
    const i=this.q.findIndex(p=>!char||p.char===char);
    if(i>=0)return Promise.resolve(this.q.splice(i,1)[0].bytes);
    return new Promise((ok,no)=>{
      const w={ok,no,char,timer:setTimeout(()=>{const k=this.waiters.indexOf(w);if(k>=0)this.waiters.splice(k,1);const e=new Error('The dive computer stopped answering.');e.timeout=true;no(e)},ms==null?5000:ms)};
      this.waiters.push(w)});
  }
  read(ms){return this._next(null,ms)}
  readFrom(char,ms){return this._next(String(char).toLowerCase(),ms)}
  async readBytes(n,ms){
    const out=new Uint8Array(n);let got=0;
    while(got<n){
      if(!this.rest||!this.rest.length)this.rest=await this.read(ms);
      const k=Math.min(n-got,this.rest.length);out.set(this.rest.subarray(0,k),got);got+=k;this.rest=this.rest.subarray(k);
    }
    return out;
  }
  purge(){this.q.length=0;this.rest=null}
  sleep(ms){return new Promise(r=>setTimeout(r,ms))}
  getValue(char){if(!this.getter)return Promise.reject(new Error('This link cannot read a value.'));return this.getter(String(char).toLowerCase())}
}

/* ---- small things every reader needs */
const B={
  u16le:(a,o)=>a[o]|a[o+1]<<8,u16be:(a,o)=>a[o]<<8|a[o+1],
  u24le:(a,o)=>a[o]|a[o+1]<<8|a[o+2]<<16,u24be:(a,o)=>a[o]<<16|a[o+1]<<8|a[o+2],
  u32le:(a,o)=>(a[o]|a[o+1]<<8|a[o+2]<<16|a[o+3]<<24)>>>0,u32be:(a,o)=>(a[o]<<24|a[o+1]<<16|a[o+2]<<8|a[o+3])>>>0,
  i16le:(a,o)=>(a[o]|a[o+1]<<8)<<16>>16,i16be:(a,o)=>(a[o]<<8|a[o+1])<<16>>16,
  i32le:(a,o)=>a[o]|a[o+1]<<8|a[o+2]<<16|a[o+3]<<24,i32be:(a,o)=>a[o]<<24|a[o+1]<<16|a[o+2]<<8|a[o+3],
  bcd:v=>(v>>4)*10+(v&15),
  hex:a=>Array.from(a,x=>x.toString(16).padStart(2,'0')).join(''),
  unhex:s=>Uint8Array.from((String(s).match(/../g)||[]).map(x=>parseInt(x,16))),
  ascii:a=>String.fromCharCode(...a).replace(/[^\x20-\x7E]/g,'').trim(),
  bytes:s=>Uint8Array.from(String(s),c=>c.charCodeAt(0)&255),
  cat:(...p)=>{const n=p.reduce((a,x)=>a+x.length,0),o=new Uint8Array(n);let k=0;for(const x of p){o.set(x,k);k+=x.length}return o},
  eq:(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]),
  /* '2026-05-28T14:26' from the parts of a date, or null if they are not a real date */
  stamp:(y,mo,d,h,mi)=>{const z=n=>String(n).padStart(2,'0');if(!(y>=1990&&y<2100&&mo>=1&&mo<=12&&d>=1&&d<=31&&h>=0&&h<24&&mi>=0&&mi<60))return null;return y+'-'+z(mo)+'-'+z(d)+'T'+z(h)+':'+z(mi)},
  /* the same from seconds since 1970, read as a clock already set to local time */
  stampUnix:s=>{const d=new Date(s*1000);return isNaN(d)?null:d.toISOString().slice(0,16)}
};
/* checksums, by the names libdivecomputer gives them */
const C={
  add8:(a,init=0)=>{let c=init;for(const x of a)c=(c+x)&255;return c},
  add16:(a,init=0)=>{let c=init;for(const x of a)c=(c+x)&0xFFFF;return c},
  add32:(a,init=0)=>{let c=init;for(const x of a)c=(c+x)>>>0;return c},
  xor8:(a,init=0)=>{let c=init;for(const x of a)c^=x;return c&255},
  /* CRC-16/CCITT, polynomial 0x1021, bits taken most significant first; init and final xor as given */
  crc16ccitt:(a,init=0xFFFF,xorout=0)=>{let c=init;for(const x of a){c^=x<<8;for(let i=0;i<8;i++)c=c&0x8000?((c<<1)^0x1021)&0xFFFF:(c<<1)&0xFFFF}return c^xorout},
  /* the reflected kind (polynomial 0x8408), as X.25 and Kermit use */
  crc16r:(a,init=0xFFFF,xorout=0)=>{let c=init;for(const x of a){c^=x;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0x8408:c>>>1}return (c^xorout)&0xFFFF},
  /* CRC-16/ANSI (ARC), polynomial 0xA001 reflected */
  crc16ansi:(a,init=0,xorout=0)=>{let c=init;for(const x of a){c^=x;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xA001:c>>>1}return (c^xorout)&0xFFFF},
  /* CRC-32, the zip kind */
  crc32:(a,init=0xFFFFFFFF,xorout=0xFFFFFFFF)=>{let c=init;for(const x of a){c^=x;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xEDB88320:c>>>1}return (c^xorout)>>>0}
};

root.SlateDC={drivers,register,pick,channel,Port,B,C,SERIAL};
if(typeof module!=='undefined')module.exports=root.SlateDC;
})(typeof window!=='undefined'?window:globalThis);
