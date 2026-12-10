/* Self-test for the Mares reader: runs download() against simulated computers written from the device side of the protocol.
   node mares.test.js -> prints 'ok' and exits 0. */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const M=require('../../dc/mares.js');
const B=DC.B,C=DC.C;
M.tune.pause=0;

const w16=(a,o,v)=>{a[o]=v&255;a[o+1]=v>>>8&255};
const w32=(a,o,v)=>{w16(a,o,v&0xFFFF);w16(a,o+2,v>>>16)};
const near=(a,b,what)=>assert.ok(Math.abs(a-b)<1e-6,what+': '+a+' is not '+b);

/* ---- simulated computers */

/* Answers commands the way the hardware does. opt.stream: answers go out as a byte stream cut into small packets
   (BlueLink Pro, Genius); otherwise one answer per packet, with a lone acknowledgement before a payload is taken.
   opt.memory: the raw memory. opt.objects: {'index:sub': bytes | {error: code}}. opt.spoil(cmd, answer): may damage it. */
function computer(opt){
  const port=new DC.Port(async bytes=>{setImmediate(()=>take(bytes))},{name:opt.name,mtu:opt.stream?20:244});
  const sim={port,commands:[],reads:[]};
  let buf=[],pending=null,obj=null;
  const need={0xE7:8,0xBF:16};
  function reply(cmd,data){
    let out=B.cat(Uint8Array.of(0xAA),data,Uint8Array.of(0xEA));
    if(opt.spoil)out=opt.spoil(cmd,out)||out;
    if(opt.stream)for(let o=0;o<out.length;o+=17)port.feed(out.slice(o,o+17));     // an odd size, to cross packet borders
    else if(need[cmd])port.feed(out.slice(1));                                    // the acknowledgement has already gone
    else port.feed(out);
  }
  function run(cmd,data){
    sim.commands.push(cmd);
    if(cmd===0xC2){
      const v=new Uint8Array(140);
      v.set(B.bytes(opt.product),0x46);
      return reply(cmd,v);
    }
    if(cmd===0xB3){const r=new Uint8Array(4);w32(r,0,opt.flash||0x40000);return reply(cmd,r)}
    if(cmd===0xE7){
      const addr=B.u32le(data,0),len=B.u32le(data,4);
      sim.reads.push([addr,len]);
      return reply(cmd,opt.memory.slice(addr,addr+len));
    }
    if(cmd===0xBF){
      assert.strictEqual(data[0],0x40);
      const key=B.u16le(data,1)+':'+data[3],o=opt.objects[key],r=new Uint8Array(16);
      r.set(data.subarray(1,4),1);
      if(!o||o.error){r[0]=0x80;w32(r,4,o?o.error:0x06020000)}
      else if(o.length<=12){r[0]=0x42;r.set(o,4)}
      else{r[0]=0x41;w32(r,4,o.length);obj={data:o,at:0,turn:0,last:null}}
      return reply(cmd,r);
    }
    if(cmd===0xAC||cmd===0xFE){
      const turn=cmd===0xFE?1:0;
      if(obj.last&&turn!==obj.turn)return reply(cmd,obj.last);                     // asked again: the same piece
      assert.strictEqual(turn,obj.turn);
      const max=opt.stream?124:97,n=Math.min(max,obj.data.length-obj.at);
      obj.last=B.cat(Uint8Array.of(turn<<4),obj.data.slice(obj.at,obj.at+n));
      obj.at+=n;obj.turn^=1;
      return reply(cmd,obj.last);
    }
    throw new Error('simulator: unknown command '+cmd);
  }
  function take(bytes){
    buf.push(...bytes);
    for(;;){
      if(pending==null){
        if(buf.length<2)return;
        const cmd=buf[0];
        assert.strictEqual(buf[1],cmd^0xA5,'command check byte');
        buf=buf.slice(2);
        if(need[cmd]){pending=cmd;if(!opt.stream)port.feed(Uint8Array.of(0xAA))}
        else run(cmd,null);
      }else{
        if(buf.length<need[pending])return;
        const cmd=pending,data=Uint8Array.from(buf.slice(0,need[cmd]));
        buf=buf.slice(need[cmd]);pending=null;
        run(cmd,data);
      }
    }
  }
  return sim;
}

async function run(sim,known,cancelAfter){
  const dives=[],logs=[],progress=[];
  const ctx={model:'',known:fp=>!!(known&&known.includes(fp)),dive:d=>dives.push(d),progress:t=>progress.push(t),
    log:t=>logs.push(t),cancelled:()=>cancelAfter!=null&&dives.length>=cancelAfter,ask:async()=>null,get:()=>null,set:()=>{}};
  await M.download(sim.port,ctx);
  return{dives,logs,progress};
}

/* ---- raw logs, built by hand */
function dateBytes(y,mo,d,h,mi){const a=new Uint8Array(10);w16(a,0,h);w16(a,2,mi);w16(a,4,d);w16(a,6,mo-1);w16(a,8,y-1900);return a}

/* Puck Pro / Quad: [length][8-byte samples][0x5C summary: kind, count, then the fields] */
function puckDive(o){
  const n=o.samples.length,len=4+0x5C+n*8,a=new Uint8Array(len);
  w32(a,0,len);
  o.samples.forEach((s,i)=>{w16(a,4+i*8,s.d*10);w16(a,4+i*8+2,(s.temp*10)|(s.gas||0)<<12)});
  const h=4+n*8,p=h+4;
  w16(a,h,o.mode);w16(a,h+2,n);
  w16(a,p+0x00,o.max*10);a.set(dateBytes(...o.date),p+0x02);
  w16(a,p+0x0C,o.settings);
  for(let i=0;i<3;i++){a[p+0x10+i*4]=o.gases[i]||0;a[p+0x10+i*4+1]=o.gases[i]?0:0x80}
  w16(a,p+0x22,o.atm*8);w16(a,p+0x26,o.avg*10);w16(a,p+0x42,o.tmin*10&0xFFFF);w16(a,p+0x44,o.tmax*10);
  return a;
}
/* Smart Air: [length][12-byte samples, 8 more after every fourth][0x84 summary, count and kind in its last four bytes] */
function smartAirDive(o){
  const n=o.samples.length,len=4+0x84+n*12+Math.floor(n/4)*8,a=new Uint8Array(len);
  w32(a,0,len);
  let at=4;
  o.samples.forEach((s,i)=>{
    w16(a,at,s.d*10);w16(a,at+2,(s.temp*10)|(s.gas||0)<<12);at+=12;
    if((i+1)%4===0){w16(a,at,Math.round(s.p*100));at+=8}
  });
  const p=at;
  w16(a,p+0x00,o.max*10);a.set(dateBytes(...o.date),p+0x02);
  w16(a,p+0x0C,o.settings);
  for(let i=0;i<3;i++){a[p+0x10+i*4]=o.gases[i]||0;a[p+0x10+i*4+1]=o.gases[i]?0:0x80}
  w16(a,p+0x22,o.atm*8);w16(a,p+0x26,o.avg*10);w16(a,p+0x42,o.tmin*10&0xFFFF);
  w16(a,p+0x5C,o.tank[0]*100);w16(a,p+0x5E,o.tank[1]*100);          // first tank: start and end
  w16(a,p+0x60,0);w16(a,p+0x62,36000);                               // second tank: not paired
  w16(a,p+0x68,o.tank[2]);w16(a,p+0x6A,o.tank[3]);                   // first tank: size and working pressure
  w16(a,p+0x80,n);w16(a,p+0x82,o.mode);
  return a;
}
/* Smart: the same as the Puck Pro, but the summary starts with its fields and ends with the count and the kind */
function smartDive(o){
  const a=puckDive(o),h=a.length-0x5C,kind=a.slice(h,h+2),count=a.slice(h+2,h+4);
  a.copyWithin(h,h+4);a.set(count,a.length-4);a.set(kind,a.length-2);
  return a;
}
/* Smart freedive: [length][6-byte descents][0x2E summary, count and kind last] */
function smartFreeDive(o){
  const n=o.drops.length,len=4+0x2E+n*6,a=new Uint8Array(len);
  w32(a,0,len);
  o.drops.forEach((s,i)=>{w16(a,4+i*6,s[0]*10);w16(a,4+i*6+2,s[1]);w16(a,4+i*6+4,s[2])});
  const p=4+n*6;
  w16(a,p+0x08,o.settings);w16(a,p+0x0C,o.time);w16(a,p+0x18,o.atm);w16(a,p+0x1A,o.max*10);w16(a,p+0x1C,o.tmin*10);
  a.set(dateBytes(...o.date),p+0x20);
  w16(a,p+0x2A,n);w16(a,p+0x2C,3);
  return a;
}
/* memory with the dives laid oldest first, the first one starting at `from`, wrapping at the end of the ring */
function memory(size,begin,end,from,pointerAt,serial,dives){
  const m=new Uint8Array(size).fill(0xFF);
  w32(m,0x0C,serial);
  let at=from;
  for(const d of dives)for(const x of d){m[at]=x;if(++at===end)at=begin}
  if(pointerAt===0x3001)w32(m,0x2001,0);                             // older place holds nothing useful
  w32(m,pointerAt,at);
  return m;
}

/* ---- object logs, built by hand */
function record(kind,size,fill){
  const a=new Uint8Array(size);
  a.set(B.bytes(kind),0);a.set(B.bytes(kind),size-4);
  if(fill)fill(a,4);
  w16(a,size-6,C.crc16ccitt(a.subarray(4,size-6),0,0));
  return a;
}
function geniusDive(o){
  const head=new Uint8Array(0xB8+16);
  w16(head,0,1);head[2]=0;head[3]=1;                                  // summary version 1.0
  const [y,mo,d,h,mi]=o.date;
  w32(head,8,(h|mi<<5|d<<11|mo<<16|y<<20)>>>0);
  w32(head,0x0C,o.mode|o.salt<<5|o.wait<<13);
  w16(head,0x20,o.samples.length);
  w16(head,0x22,o.max*10);w16(head,0x24,o.avg*10);w16(head,0x26,o.tmax*10);w16(head,0x28,o.tmin*10);
  head[0x34]=1;w16(head,0x3E,o.atm);
  o.gases.forEach((g,i)=>{
    const at=0x54+i*20;
    w32(head,at,g.o2|(100-g.o2-g.he)<<7|g.he<<14|1<<21);
    if(g.tank){w16(head,at+4,g.tank[0]*100);w16(head,at+6,g.tank[1]*100);w16(head,at+8,g.tank[2]);w16(head,at+10,g.tank[3])}
  });
  const parts=[Uint8Array.of(0,0,0,1),record('DSTR',58)];           // profile version 1.0
  for(const s of o.samples){
    parts.push(record('DPRS',34,(a,b)=>{
      w16(a,b,s.d*10);w16(a,b+4,s.temp*10);w16(a,b+0x0A,s.deco?3:40);
      w32(a,b+0x14,((s.gas||0)<<6|(s.deco?1<<18|6<<19:0))>>>0);
    }));
    if(s.p!=null)parts.push(record('AIRS',16,(a,b)=>w16(a,b,Math.round(s.p*100))));
  }
  parts.push(record('TISS',138),record('DEND',162));
  return{head,body:B.cat(...parts)};
}
function geniusObjects(dives,serialText){
  const o={'8192:2':Uint8Array.of(0x1C,0,0,0,0,0,0,0,0,0,0,0),'8192:4':B.bytes(serialText),'8200:1':Uint8Array.of(dives.length,0,0,0,0,0,0,0,0,0,0,0)};
  dives.forEach((d,i)=>{o[(0x3000+i)+':2']=d.head;o[(0x3000+i)+':3']=d.body});
  return o;
}

(async()=>{
  /* names */
  const pick=n=>{const p=DC.pick({name:n});return p?p.model:null};
  assert.strictEqual(pick('Mares bluelink pro'),'BlueLink Pro');
  assert.strictEqual(pick('MARES BLUELINK PRO 1234'),'BlueLink Pro');
  assert.strictEqual(pick('Mares Genius'),'Genius');
  assert.strictEqual(pick('Sirius'),'Sirius');
  assert.strictEqual(pick('Sirius L'),'Sirius L');
  assert.strictEqual(pick('Quad Ci'),'Quad Ci');
  assert.strictEqual(pick('Quad2'),'Quad 2');
  assert.strictEqual(pick('Puck4'),'Puck 4');
  assert.strictEqual(pick('Puck Lite'),'Puck Lite');
  assert.strictEqual(pick('Puck Pro U'),'Puck Pro Ultra');
  assert.strictEqual(pick('Puck'),'Puck Pro EZ');
  for(const n of ['Mares','Quad','Shearwater Perdix','Mares Smart','','Perdix Sirius'])assert.strictEqual(pick(n),null,n);

  /* ---- Puck Pro through the BlueLink Pro: two nitrox dives, the newer with a gas switch */
  const older=puckDive({mode:2,date:[2026,5,27,9,5],max:18.4,avg:11.2,atm:1013,tmin:19.5,tmax:22,settings:0x0100|1<<10,gases:[32],
    samples:Array.from({length:60},(_,i)=>({d:i<30?i*0.6:(60-i)*0.6,temp:20}))});
  const newer=puckDive({mode:2,date:[2026,5,28,14,26],max:31.2,avg:14,atm:1009,tmin:-1.5,tmax:21,settings:0x0100|0x10|3<<10,gases:[28,50],
    samples:[5,12,20,31.2,28,22,15,9,6,6,5,3].map((d,i)=>({d,temp:18.5+i/10,gas:i>=8?1:0}))});
  let sim=computer({name:'Mares bluelink pro',stream:true,product:'Puck Pro',memory:memory(0x40000,0xA000,0x40000,0xA000,0x2001,123456,[older,newer])});
  let r=await run(sim);
  assert.strictEqual(r.dives.length,2);
  let d=r.dives[0];
  assert.strictEqual(d.fp,B.hex(dateBytes(2026,5,28,14,26)));
  assert.strictEqual(d.start,'2026-05-28T14:26');
  assert.strictEqual(d.duration,12*20-180);
  near(d.maxDepth,31.2,'max depth');near(d.avgDepth,14,'average depth');near(d.tMin,-1.5,'coldest');near(d.surfP,1.009,'surface');
  assert.strictEqual(d.mode,'oc-rec');assert.strictEqual(d.water,'fresh');assert.strictEqual(d.serial,'123456');
  assert.deepStrictEqual(d.gases,[{o2:28,he:0},{o2:50,he:0}]);
  assert.strictEqual(d.tanks,undefined);
  assert.strictEqual(d.samples.length,12);
  assert.deepStrictEqual(d.samples[0],{t:20,d:5,temp:18.5,gas:0});
  assert.deepStrictEqual(d.samples[3],{t:80,d:31.2,temp:18.8});
  assert.deepStrictEqual(d.samples[8],{t:180,d:6,temp:19.3,gas:1});
  assert.strictEqual(d.samples.filter(s=>'gas' in s).length,2);
  d=r.dives[1];
  assert.strictEqual(d.start,'2026-05-27T09:05');
  assert.strictEqual(d.duration,60*5-180);
  assert.strictEqual(d.water,'salt');near(d.maxDepth,18.4,'max depth');near(d.tMin,19.5,'coldest');
  assert.deepStrictEqual(d.gases,[{o2:32,he:0}]);
  assert.strictEqual(d.samples[59].t,300);
  assert.ok(sim.reads.every(x=>x[1]<=256),'memory asked for in small pieces');

  /* stopping at a dive already held: the older dive's profile is never fetched */
  const all=sim.reads.length;
  sim=computer({name:'Mares bluelink pro',stream:true,product:'Puck Pro',memory:memory(0x40000,0xA000,0x40000,0xA000,0x2001,123456,[older,newer])});
  r=await run(sim,[B.hex(dateBytes(2026,5,27,9,5))]);
  assert.strictEqual(r.dives.length,1);
  assert.strictEqual(r.dives[0].start,'2026-05-28T14:26');
  assert.ok(sim.reads.length<all,'fewer reads when stopping early');

  /* the person closing the dialog */
  sim=computer({name:'Mares bluelink pro',stream:true,product:'Puck Pro',memory:memory(0x40000,0xA000,0x40000,0xA000,0x2001,123456,[older,newer])});
  r=await run(sim,null,1);
  assert.strictEqual(r.dives.length,1);

  /* an empty log */
  sim=computer({name:'Mares bluelink pro',stream:true,product:'Puck Pro',memory:new Uint8Array(0x40000).fill(0xFF)});
  r=await run(sim);
  assert.strictEqual(r.dives.length,0);

  /* a Quad with the larger memory, its pointer at the newer place */
  sim=computer({name:'Mares bluelink pro',stream:true,product:'Quad',flash:0x100000,memory:memory(0x100000,0xA000,0x100000,0x90000,0x3001,77,[older,newer])});
  r=await run(sim);
  assert.strictEqual(r.dives.length,2);
  assert.ok(sim.commands.includes(0xB3));

  /* ---- Smart Air: tank pressure, a log that wraps around the end of the ring, and a freedive layout */
  const air=smartAirDive({mode:0,date:[2026,6,1,8,0],max:12.5,avg:8,atm:1020,tmin:24,settings:0x0100|2<<10,gases:[],tank:[207,55,12,232],
    samples:Array.from({length:22},(_,i)=>({d:Math.min(i,21-i)*1.2+0.1,temp:24,p:200-i*5}))});
  const air2=smartAirDive({mode:0,date:[2026,6,2,8,30],max:10,avg:6,atm:1020,tmin:23,settings:1<<10,gases:[],tank:[3000/100,500/100,80,3000],
    samples:Array.from({length:40},(_,i)=>({d:5,temp:23,p:180-i}))});
  sim=computer({name:'Mares bluelink pro',stream:true,product:'Smart Air',memory:memory(0x100000,0xE000,0x100000,0x100000-300,0x2001,9,[air,air2])});
  r=await run(sim);
  assert.strictEqual(r.dives.length,2);
  d=r.dives[1];
  assert.strictEqual(d.start,'2026-06-01T08:00');
  assert.strictEqual(d.duration,22*10-180);
  assert.deepStrictEqual(d.gases,[{o2:21,he:0}]);
  assert.deepStrictEqual(d.tanks,[{p0:207,p1:55,vol:12}]);
  near(d.maxDepth,12.5,'max depth');near(d.surfP,1.02,'surface');
  assert.strictEqual(d.samples.length,22);
  assert.strictEqual(d.samples[3].p,185);assert.strictEqual(d.samples[7].p,165);assert.strictEqual(d.samples[2].p,undefined);
  assert.strictEqual(d.samples[0].gas,0);
  d=r.dives[0];
  assert.strictEqual(d.start,'2026-06-02T08:30');
  assert.strictEqual(d.tanks[0].vol,11.1);   // 80 cubic feet at 3000 psi

  const free=smartFreeDive({date:[2026,7,4,11,45],settings:0,time:95,atm:1015,max:21.5,tmin:26,drops:[[15,40,30],[21.5,55,120]]});
  const smartScuba=smartDive({mode:2,date:[2026,7,3,15,0],max:20,avg:12,atm:1013,tmin:22,tmax:25,settings:0x0100,gases:[36],
    samples:Array.from({length:200},()=>({d:12,temp:22}))});
  sim=computer({name:'Mares bluelink pro',stream:true,product:'Smart',memory:memory(0x40000,0xA000,0x40000,0xB000,0x2001,5,[smartScuba,free])});
  r=await run(sim);
  assert.strictEqual(r.dives.length,2);
  d=r.dives[0];
  assert.strictEqual(d.mode,'free');assert.strictEqual(d.start,'2026-07-04T11:45');assert.strictEqual(d.duration,95);
  near(d.maxDepth,21.5,'max depth');near(d.tMin,26,'coldest');near(d.surfP,1.015,'surface');
  assert.strictEqual(d.fp,B.hex(dateBytes(2026,7,4,11,45)));
  assert.deepStrictEqual(d.samples,[{t:30,d:0},{t:70,d:15},{t:190,d:0},{t:245,d:21.5}]);
  d=r.dives[1];
  assert.strictEqual(d.start,'2026-07-03T15:00');assert.strictEqual(d.duration,200-180);assert.strictEqual(d.fp,B.hex(dateBytes(2026,7,3,15,0)));
  assert.deepStrictEqual(d.gases,[{o2:36,he:0}]);near(d.maxDepth,20,'max depth');

  /* a garbled answer (wrong closing byte) is asked for again, and given up on when it stays wrong */
  let spoiled=0;
  sim=computer({name:'Mares bluelink pro',stream:true,product:'Puck Pro',memory:memory(0x40000,0xA000,0x40000,0xA000,0x2001,1,[older]),
    spoil:(cmd,out)=>{if(cmd===0xE7&&spoiled++<2){out[out.length-1]=0x00}return out}});
  r=await run(sim);
  assert.strictEqual(r.dives.length,1);
  sim=computer({name:'Mares bluelink pro',stream:true,product:'Puck Pro',memory:memory(0x40000,0xA000,0x40000,0xA000,0x2001,1,[older]),
    spoil:(cmd,out)=>{if(cmd===0xE7)out[out.length-1]=0x00;return out}});
  await assert.rejects(run(sim),/unexpected/);
  /* a dive whose stored length disagrees with its contents is refused by the parser */
  const bad=newer.slice();w16(bad,newer.length-0x5C+2,11);
  assert.throws(()=>M.parseRaw('Puck Pro',bad,'1'));

  /* ---- Sirius (own radio, one answer per packet): two dives, tank pressure, a gas switch, and decompression */
  const g1=geniusDive({date:[2026,8,10,10,15],mode:3,salt:1,wait:5,max:45.3,avg:22.1,tmax:25,tmin:14.5,atm:1011,
    gases:[{o2:21,he:35,tank:[210,60,12,232]},{o2:50,he:0}],
    samples:Array.from({length:100},(_,i)=>({d:i<50?i*0.9:(100-i)*0.9,temp:i<50?25-i/5:15,gas:i>=70?1:0,deco:i>=60&&i<80,p:i<70?210-i*2:null}))});
  const g2=geniusDive({date:[2026,8,9,16,40],mode:1,salt:0,wait:3,max:12,avg:7,tmax:26,tmin:21,atm:1013,
    gases:[{o2:32,he:0}],samples:Array.from({length:48},()=>({d:7,temp:21}))});
  const objects=geniusObjects([g1,g2],'0123456789004321');
  sim=computer({name:'Sirius',product:'Sirius',objects});
  r=await run(sim);
  assert.strictEqual(r.dives.length,2);
  d=r.dives[0];
  assert.strictEqual(d.fp,B.hex(g1.head.subarray(8,12)));
  assert.strictEqual(d.start,'2026-08-10T10:15');
  assert.strictEqual(d.duration,100*5-5*60);
  near(d.maxDepth,45.3,'max depth');near(d.avgDepth,22.1,'average depth');near(d.tMin,14.5,'coldest');near(d.surfP,1.011,'surface');
  assert.strictEqual(d.mode,'oc-tec');assert.strictEqual(d.water,'salt');assert.strictEqual(d.serial,'4321');
  assert.deepStrictEqual(d.gases,[{o2:21,he:35},{o2:50,he:0}]);
  assert.deepStrictEqual(d.tanks,[{p0:210,p1:60,vol:12}]);
  assert.strictEqual(d.decoSec,20*5);
  assert.strictEqual(d.samples.length,100);
  assert.deepStrictEqual(d.samples[0],{t:5,d:0,temp:25,gas:0,deco:false,p:210});
  assert.deepStrictEqual(d.samples[65],{t:330,d:31.5,temp:15,deco:true,p:80});
  assert.deepStrictEqual(d.samples[70],{t:355,d:27,temp:15,gas:1,deco:true});
  d=r.dives[1];
  assert.strictEqual(d.start,'2026-08-09T16:40');assert.strictEqual(d.duration,48*5-180);
  assert.strictEqual(d.mode,'oc-rec');assert.strictEqual(d.water,'fresh');assert.strictEqual(d.tanks,undefined);
  assert.deepStrictEqual(d.gases,[{o2:32,he:0}]);
  assert.strictEqual(r.progress[r.progress.length-1],'Downloading dive 2 of 2…');

  /* stopping at a dive already held, from its summary alone */
  sim=computer({name:'Sirius',product:'Sirius',objects});
  r=await run(sim,[B.hex(g2.head.subarray(8,12))]);
  assert.strictEqual(r.dives.length,1);
  assert.strictEqual(sim.commands.filter(c=>c===0xBF).length,6);    // model, serial, count, one summary and profile, and the next summary

  /* the same log through a Genius, whose link is a byte stream with fixed-size pieces */
  sim=computer({name:'Mares Genius',stream:true,product:'Genius',objects});
  r=await run(sim);
  assert.strictEqual(r.dives.length,2);
  assert.strictEqual(r.dives[0].samples.length,100);
  assert.strictEqual(r.dives[0].samples[65].p,80);

  /* a profile the computer no longer has: the summary still comes through */
  const lost=Object.assign({},objects,{'12288:3':{error:0x08000020}});
  sim=computer({name:'Quad2',product:'Quad2',objects:lost});
  r=await run(sim);
  assert.strictEqual(r.dives.length,2);
  assert.strictEqual(r.dives[0].samples.length,0);near(r.dives[0].maxDepth,45.3,'max depth');
  /* any other refusal is an error */
  sim=computer({name:'Quad2',product:'Quad2',objects:Object.assign({},objects,{'12288:3':{error:0x06010000}})});
  await assert.rejects(run(sim),/unexpected/);

  /* a corrupted checksum in the profile is rejected */
  const body=g1.body.slice();body[4+58+4+1]^=0x40;                  // one bit in the first sample's depth
  sim=computer({name:'Sirius',product:'Sirius',objects:geniusObjects([{head:g1.head,body},g2],'0123456789004321')});
  await assert.rejects(run(sim),/could not be read/);
  /* and so is a damaged answer on the link */
  sim=computer({name:'Sirius',product:'Sirius',objects,spoil:(cmd,out)=>{if(cmd===0xAC)out[out.length-1]=1;return out}});
  await assert.rejects(run(sim),/unexpected/);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
