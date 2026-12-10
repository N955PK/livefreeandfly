/* Self-test for the Suunto EON Steel reader: a simulated computer with a hand-built logbook, talked to through a port. */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const drv=require('../../dc/suunto-eonsteel.js');
const B=DC.B,C=DC.C;

/* ---- building a dive file the way the computer writes it */
const le16=v=>[v&255,v>>8&255],le32=v=>[v&255,v>>>8&255,v>>>16&255,v>>>24&255];
const fl32=v=>{const b=new Uint8Array(4);new DataView(b.buffer).setFloat32(0,v,true);return[...b]};
const str=s=>[...B.bytes(s)];
class Log{
  constructor(){this.b=[...str('SBEM'),0,0,0,0]}
  /* declares type `id`; a long declaration uses the four-byte length form */
  type(id,lines){
    const body=[...le16(id),...str(lines.join('\n')),0];
    this.b.push(0);
    if(body.length>=255)this.b.push(0xFF,...le32(body.length));else this.b.push(body.length);
    this.b.push(...body);return this;
  }
  rec(id,data){
    if(id>=255)this.b.push(0xFF,...le16(id));else this.b.push(id);
    if(data.length>=255)this.b.push(0xFF,...le32(data.length));else this.b.push(data.length);
    this.b.push(...data);return this;
  }
  bytes(){return Uint8Array.from(this.b)}
}
const S='sml.DeviceLog.Samples',H='sml.DeviceLog.Header.',G=H+'Diving.Gases';
function header(log,o){
  log.type(1,['<PTH>sml.DeviceLog.Device.SerialNumber','<FRM>utf8']).rec(1,[...str('123456789012'),0]);
  log.type(2,['<PTH>'+H+'Depth.Max','<FRM>float32,precision=2']).rec(2,fl32(o.max));
  log.type(3,['<PTH>'+H+'Depth.Avg','<FRM>float32,precision=2']).rec(3,fl32(o.avg));
  log.type(4,['<PTH>'+H+'Diving.SurfacePressure','<FRM>uint32']).rec(4,le32(o.surf));
  log.type(5,['<PTH>'+H+'Diving.DiveMode','<FRM>utf8']).rec(5,[...str(o.mode),0]);
  log.type(6,['<PTH>'+H+'Diving.Algorithm','<FRM>utf8']).rec(6,[...str('Suunto Fused RGBM'),0]);
  log.type(10,['<PTH>'+G+'+Gas.State','<FRM>enum:0=Off,1=Primary,3=Diluent,4=Oxygen']);
  log.type(11,['<PTH>'+G+'.Gas.Oxygen','<FRM>uint8,precision=2']);
  log.type(12,['<PTH>'+G+'.Gas.Helium','<FRM>uint8,precision=2']);
  log.type(13,['<PTH>'+G+'.Gas.TankSize','<FRM>float32,precision=5']);
  log.type(14,['<PTH>'+G+'.Gas.TankFillPressure','<FRM>float32,precision=0']);
  for(const g of o.gases){log.rec(10,[g.state]).rec(11,[g.o2]).rec(12,[g.he]);if(g.vol)log.rec(13,fl32(g.vol)).rec(14,fl32(232))}
}
function sampleTypes(log){
  log.type(20,['<PTH>'+S+'+Sample.Time','<FRM>duint16,precision=3']);
  log.type(21,['<PTH>'+S+'.Sample.Depth','<FRM>uint16,precision=2,nillable=65535']);
  log.type(22,['<PTH>'+S+'.Sample.Temperature','<FRM>int16,precision=2,nillable=-3000']);
  log.type(23,['<PTH>'+S+'.Sample.NoDecTime','<FRM>int16,nillable=-1']);
  log.type(24,['<PTH>'+S+'.Sample.Ceiling','<FRM>uint16,precision=2,nillable=65535']);
  log.type(25,['<PTH>'+S+'.Sample.TimeToSurface','<FRM>uint16,nillable=65535']);
  log.type(26,['<PTH>'+S+'.Sample.Cylinders+Cylinder.GasNumber','<FRM>uint8']);
  log.type(27,['<PTH>'+S+'.Sample.Cylinders.Cylinder.Pressure','<FRM>uint16,nillable=65535']);
  log.type(28,['<PTH>'+S+'.Sample.Events.GasSwitch.GasNumber','<FRM>uint16']);
  log.type(29,['<PTH>'+S+'.Sample.Events+Notify.Type','<FRM>enum:0=NoFly Time,1=Depth,7=Safety Stop']);
  log.type(30,['<PTH>'+S+'.Sample.Events.Notify.Active','<FRM>bool']);
  /* a type the reader has no use for, declared with a long text to exercise the long length form */
  log.type(31,['<PTH>sml.DeviceLog.Unused.'+'x'.repeat(260),'<FRM>uint8','<MOD>whatever']).rec(31,[9]);
  log.type(300,['<GRP>20,21,22,23,24,25','<MOD>sample']);
  log.type(301,['<GRP>26,27']);
  log.type(302,['<GRP>29,30']);
}
/* one sample record: ms since the last, depth cm, temperature in tenths, no-stop minutes, ceiling cm, ascent time */
const smp=(dt,cm,temp,ndl,ceil,tts)=>[...le16(dt),...le16(cm),...le16(temp&0xFFFF),...le16(ndl&0xFFFF),...le16(ceil),...le16(tts)];

/* dive A (older): air, one tank with a transmitter, 6 samples 10 s apart */
function diveA(){
  const log=new Log();
  header(log,{max:18.5,avg:11.25,surf:101300,mode:'Air',gases:[{state:1,o2:21,he:0,vol:12}]});
  sampleTypes(log);
  const pts=[[300,215],[1000,208],[1850,201],[1840,194],[900,187],[300,180]],press=[20000,19500,19000,18500,0xFFFF,17500];
  pts.forEach(([cm,t],i)=>{
    log.rec(300,smp(10000,cm,t,i===4?-1:99,0xFFFF,0xFFFF));   /* no-stop time blank but no ceiling: not deco */
    log.rec(301,[1,...le16(press[i])]);
    if(i===3)log.rec(302,[7,1]);
  });
  return log.bytes();
}
/* dive B (newer): trimix with three gases (one switched off), a switch to the deco gas, and a stretch of deco. 0x7E7D and
   0x7D7E as depths make sure the framing's special bytes get through; enough samples to need several reads. */
function diveB(){
  const log=new Log();
  header(log,{max:40.25,avg:22.5,surf:98000,mode:'Trimix',gases:[{state:1,o2:18,he:45,vol:0.012},{state:0,o2:32,he:0},{state:1,o2:50,he:0}]});
  sampleTypes(log);
  log.rec(28,le16(1));                                  /* the starting gas, before any sample */
  for(let i=0;i<150;i++){
    let cm=2000+i,ndl=30,ceil=0xFFFF,tts=0xFFFF,temp=120-(i<100?i:100);
    if(i===10)cm=0x7E7D%4025;
    if(i===11)cm=4025;
    if(i>=60&&i<90){ndl=-1;ceil=600;tts=420}
    if(i===149)temp=-3000;                              /* blank */
    log.rec(300,smp(20000,cm,temp,ndl,ceil,tts));
    log.rec(301,[1,...le16(i===12?0x7E7D:21000-i*50)]);
    log.rec(301,[3,...le16(i===13?0x7D7E:20000-i*10)]);
    if(i===100)log.rec(28,le16(3));
  }
  return log.bytes();
}
const T_A=0x5E0B7080,T_B=0x5E0CC200,T_OLD=0x5D000000;      /* file names; B is the newest */
const hexName=t=>t.toString(16).toUpperCase().padStart(8,'0')+'.LOG';
const fpOf=t=>B.hex(Uint8Array.from(le32(t)));

/* ---- the simulated computer */
class Sim{
  constructor(files,opt={}){
    this.files=files;this.opt=opt;this.rx=new drv.Deframer();this.port=null;this.open=null;this.pos=0;this.opened=[];
    this.session=0x00010000;this.replies=0;this.dirStep=0;
  }
  attach(){this.port=new DC.Port(async b=>{this.take(b)},{name:this.opt.name||'EON Steel 1234',mtu:20});return this.port}
  take(bytes){
    assert(bytes.length<=20,'a packet of more than 20 bytes was written');
    let b=bytes;
    while(b&&b.length){const f=this.rx.push(b);if(!f)break;b=this.rx.left;this.handle(f)}
  }
  handle(f){
    const n=f.length-4;
    assert(n>=12&&B.u32le(f,n)===C.crc32(f.subarray(0,n)),'bad command frame');
    const cmd=B.u16le(f,0),session=B.u32le(f,2),seq=B.u16le(f,6),len=B.u32le(f,8),data=f.subarray(12,n);
    assert.strictEqual(len,data.length);
    let out;
    if(cmd===drv.CMD.init){
      assert.strictEqual(session,1);assert.deepStrictEqual([...data],[2,0,0x2A,0]);
      out=new Uint8Array(0x30);out.set(B.bytes('EON Steel'),0);out.set(B.bytes('123456789012'),0x10);out.set([1,6,5,0],0x20);
      return this.reply(cmd,this.session+0x1234,seq,out);
    }
    assert.strictEqual(session,(this.session|5)>>>0,'wrong session number');
    const path=()=>{assert.deepStrictEqual([...data.subarray(0,4)],[0,0,0,0]);assert.strictEqual(data[data.length-1],0);return B.ascii(data.subarray(4))};
    if(cmd===drv.CMD.dirOpen){assert.strictEqual(path(),'0:/dives');this.dirStep=0;out=[]}
    else if(cmd===drv.CMD.dirRead){
      /* two entries per answer, in no useful order, with a folder among them */
      const all=[[2,'.'],...this.files.map(f=>[1,f.name]),[2,'old']];
      const part=all.slice(this.dirStep,this.dirStep+2);this.dirStep+=2;
      out=[...le32(part.length),...le32(this.dirStep>=all.length?1:0)];
      for(const[t,nm]of part)out.push(...le32(t),...le32(nm.length),...str(nm),0);
    }
    else if(cmd===drv.CMD.dirClose)out=[];
    else if(cmd===drv.CMD.fileOpen){
      const p=path();this.open=this.files.find(x=>'0:/dives/'+x.name===p);assert(this.open,'no such file '+p);
      this.pos=0;this.opened.push(this.open.name);out=le32(0);
    }
    else if(cmd===drv.CMD.fileStat)out=[...le32(0),...le32(this.open.data.length)];
    else if(cmd===drv.CMD.fileRead){
      const tag=B.u32le(data,0),ask=B.u32le(data,4);assert(ask<=1024);
      const chunk=this.open.data.subarray(this.pos,this.pos+ask);this.pos+=chunk.length;
      out=[...le32(tag),...le32(chunk.length),...chunk];
    }
    else if(cmd===drv.CMD.fileClose){this.open=null;out=[]}
    else assert.fail('unknown command '+cmd.toString(16));
    this.reply(cmd,(this.session|5)+5,seq,Uint8Array.from(out));
  }
  reply(cmd,session,seq,data){
    const body=drv.command(cmd,session>>>0,seq,data);
    if(++this.replies===this.opt.corrupt)body[body.length-1]^=0x55;
    const f=drv.frame(body);
    for(let o=0;o<f.length;o+=20)this.port.feed(f.slice(o,o+20));
  }
}
function makeFiles(){
  return[{name:hexName(T_A),data:diveA()},{name:hexName(T_OLD),data:diveA()},{name:hexName(T_B),data:diveB()},{name:'README.TXT',data:new Uint8Array(4)}];
}
async function run(opt={}){
  const sim=new Sim(makeFiles(),opt),io=sim.attach(),dives=[],lines=[],asked=[];
  const ctx={model:'EON Steel',known:fp=>{asked.push(fp);return(opt.known||[]).includes(fp)},dive:d=>dives.push(d),
    progress:t=>lines.push(t),log:()=>{},cancelled:()=>!!opt.cancelAfter&&dives.length>=opt.cancelAfter};
  await drv.download(io,ctx);
  return{dives,sim,lines,asked};
}
const near=(a,b,eps=1e-6)=>assert(Math.abs(a-b)<eps,a+' is not '+b);

(async()=>{
  /* names */
  assert.strictEqual(drv.match({name:'EON Steel 12345'}),'EON Steel');
  assert.strictEqual(drv.match({name:'EON Steel Black 99'}),'EON Steel Black');
  assert.strictEqual(drv.match({name:'eon core ABC'}),'EON Core');
  assert.strictEqual(drv.match({name:'Suunto D5 777'}),'D5');
  for(const n of['D5','Suunto D6','EON','Suunto EON Steel','Steel','',undefined])assert.strictEqual(drv.match({name:n}),null);
  assert.strictEqual(DC.pick({name:'EON Core 1'}).driver.id,'suunto-eonsteel');

  /* framing */
  assert.deepStrictEqual([...drv.frame(Uint8Array.from([1,0x7E,0x7D,2]))],[0x7E,1,0x7D,0x5E,0x7D,0x5D,2,0x7E]);

  /* the whole logbook, newest first */
  const{dives,sim,lines,asked}=await run();
  assert.strictEqual(dives.length,3);
  assert.deepStrictEqual(sim.opened,[hexName(T_B),hexName(T_A),hexName(T_OLD)]);
  assert.deepStrictEqual(asked,[fpOf(T_B),fpOf(T_A),fpOf(T_OLD)]);
  assert(lines.includes('Downloading dive 2 of 3…'));

  const b=dives[0];
  assert.strictEqual(b.fp,'00c20c5e');
  assert.strictEqual(b.start,'2020-01-01T16:00');
  assert.strictEqual(b.duration,3000);
  near(b.maxDepth,40.25);near(b.avgDepth,22.5);
  assert.strictEqual(b.mode,'oc-tec');
  near(b.surfP,0.98);
  assert.deepStrictEqual(b.gases,[{o2:18,he:45},{o2:50,he:0}]);      /* the gas that is switched off is gone */
  assert.deepStrictEqual(b.tanks,[{p0:210,p1:135.5,vol:12},{p0:200,p1:185.1}]);
  assert.strictEqual(b.serial,'123456789012');assert.strictEqual(b.fw,'1.6.5');
  assert.strictEqual(b.samples.length,150);
  assert.strictEqual(b.samples[0].t,20);assert.strictEqual(b.samples[149].t,3000);
  near(b.samples[0].d,20);near(b.samples[10].d,(0x7E7D%4025)/100);near(b.samples[11].d,40.25);
  near(b.samples[12].p,0x7E7D/100);near(b.samples[13].p,(21000-13*50)/100);
  assert.strictEqual(b.samples[0].gas,0);                              /* the switch logged before the first sample */
  assert.strictEqual(b.samples[100].gas,1);                            /* gas number 3 is the second gas kept */
  assert.strictEqual(b.samples.filter(s=>s.gas!=null).length,2);
  assert.strictEqual(b.samples[59].deco,false);assert.strictEqual(b.samples[60].deco,true);
  assert.strictEqual(b.samples[89].deco,true);assert.strictEqual(b.samples[90].deco,false);
  assert.strictEqual(b.decoSec,600);
  near(b.tMin,2);near(b.samples[0].temp,12);
  assert.strictEqual(b.samples[149].temp,undefined);

  const a=dives[1];
  assert.strictEqual(a.fp,'80700b5e');
  assert.strictEqual(a.start,'2019-12-31T16:00');
  assert.strictEqual(a.duration,60);
  near(a.maxDepth,18.5);near(a.avgDepth,11.25);
  assert.strictEqual(a.mode,'oc-rec');
  near(a.surfP,1.013);
  assert.deepStrictEqual(a.gases,[{o2:21,he:0}]);
  assert.deepStrictEqual(a.tanks,[{p0:200,p1:175,vol:12}]);
  assert.strictEqual(a.decoSec,0);
  near(a.tMin,18);
  assert.deepStrictEqual(a.samples.map(s=>s.t),[10,20,30,40,50,60]);
  assert.deepStrictEqual(a.samples.map(s=>s.d),[3,10,18.5,18.4,9,3]);
  assert.deepStrictEqual(a.samples.map(s=>s.temp),[21.5,20.8,20.1,19.4,18.7,18]);
  assert.deepStrictEqual(a.samples.map(s=>s.p),[200,195,190,185,undefined,175]);
  assert(a.samples.every(s=>s.deco===false&&s.gas===undefined));
  assert.strictEqual(dives[2].fp,fpOf(T_OLD));

  /* stops at a dive Slate already has, without opening it */
  const k=await run({known:[fpOf(T_A)]});
  assert.strictEqual(k.dives.length,1);assert.strictEqual(k.dives[0].fp,fpOf(T_B));
  assert.deepStrictEqual(k.sim.opened,[hexName(T_B)]);
  const none=await run({known:[fpOf(T_B)]});
  assert.strictEqual(none.dives.length,0);assert.deepStrictEqual(none.sim.opened,[]);

  /* stops when the person cancels */
  assert.strictEqual((await run({cancelAfter:1})).dives.length,1);

  /* a damaged checksum is refused, wherever it happens */
  for(const at of[1,3,9]){
    await assert.rejects(run({corrupt:at}),e=>/garbled/.test(e.message));
  }

  /* a file that is not a dive log is refused */
  assert.throws(()=>drv.parseDive(Uint8Array.from([1,2,3,4,5,6,7,8,9]),T_A),/could not be read/);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
