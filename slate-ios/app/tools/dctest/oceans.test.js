/* Self-test for the Oceans S1 reader: a simulated computer answers through a SlateDC.Port. Run: node oceans.test.js */
'use strict';
const assert=require('assert');
const DC=require('../../dc/core.js');
const drv=require('../../dc/oceans.js');
const B=DC.B,C=DC.C;

/* ---- a logbook built by hand */
const T3=1779978360;                                  /* 2026-05-28 14:26:00 */
const T2=T3-86400,T1=T3-2*86400;
const many=Array.from({length:60},(_,i)=>'  '+(300+i*10)+',21,16384').join('\n');
const dives={
  1:{head:' dive 1,1,21,'+T1,body:'  150,24,1\n  620,23,16384\n  80,24,2',end:' enddive 620,45'},
  2:{head:' dive 2,0,21,'+T2,body:'  365,13,1\n  871,-2,16384\n continue 236,25\n  227,13,57600',end:' enddive 871,300'},
  3:{head:' dive 3,0,32,'+T3,body:'  510,22,1\n  1830,19,16384\n  1200,18,16416\n  900,18,32\n  500,20,16448\n'+many,end:' enddive 1830,2940'}
};
const listing='divelog v1,10s/sample\n'+[1,2,3].map(n=>dives[n].head+'\n'+dives[n].end).join('\n')+'\n dive 4,0,21,'+(T3+500)+'\nendlog\n';
const one=n=>'divelog v1,10s/sample\n'+dives[n].head+'\n'+dives[n].body+'\n'+dives[n].end+'\nendlog\n';

/* ---- the simulated computer */
function computer(opt={}){
  let sending=null,files=0;
  const port=new DC.Port(async bytes=>{
    if(sending){
      /* file transfer: 'C' starts it, each acknowledgement brings the next block */
      assert.strictEqual(bytes.length,1);
      assert.strictEqual(bytes[0],sending.at===0?0x43:0x06);
      if(sending.done){sending=null;return}
      const o=sending.at*512;
      if(o>=sending.data.length){sending.done=true;port.feed(Uint8Array.of(0x04));return}
      const seq=(sending.at+1)&255,data=sending.data.subarray(o,o+512),crc=C.crc16ccitt(data,0,0);
      const blk=B.cat([0x01,seq,255-seq],data,[crc>>8,crc&255]);
      if(opt.corrupt===sending.file&&sending.at===0)blk[100]^=1;
      sending.at++;
      for(let k=0;k<blk.length;k+=20)port.feed(blk.slice(k,k+20));
      return;
    }
    const line=String.fromCharCode(...bytes);
    assert(line.endsWith('\n'));
    const [cmd,...args]=line.trim().split(' ');
    port.asked.push(line.trim());
    const say=t=>port.feed(B.bytes(t+'\r\n'));
    const send=text=>{
      const raw=B.bytes(text),n=Math.ceil(raw.length/512)*512,data=new Uint8Array(n).fill(0x0A);
      data.set(raw);sending={data,at:0,file:++files};say(cmd+'>xmr');
    };
    if(cmd==='version')say('version>ok 1.1 42a7e564');
    else if(cmd==='dllist')send(listing);
    else if(cmd==='dlget'){assert.strictEqual(+args[1],+args[0]+1);send(one(+args[0]))}
    else assert.fail('unknown command');
  },{name:'S1 0042'});
  port.asked=[];
  return port;
}
function context(known){
  const c={model:'S1',dives:[],known:fp=>fp===known,dive:d=>c.dives.push(d),progress:()=>{},log:()=>{},cancelled:()=>false};
  return c;
}

(async()=>{
  assert.strictEqual(DC.pick({name:'S1 0042'}).model,'S1');
  assert.strictEqual(DC.pick({name:'s1'}).driver.id,'oceans');
  assert.strictEqual(DC.pick({name:'Oceans S1'}),null);
  assert.strictEqual(DC.pick({name:'S2'}),null);

  assert.strictEqual(drv.fingerprint(T3),'000000006a185078');
  assert.strictEqual(B.stampUnix(T3),'2026-05-28T14:26');

  let io=computer(),ctx=context(null);
  await drv.download(io,ctx);
  /* dive 4 has no end line in the list and is left out */
  assert.deepStrictEqual(io.asked,['version','dllist','dlget 3 4','dlget 2 3','dlget 1 2']);
  assert.strictEqual(ctx.dives.length,3);
  const [a,b,c]=ctx.dives;
  assert.strictEqual(a.fp,'000000006a185078');
  assert.strictEqual(a.start,'2026-05-28T14:26');
  assert.strictEqual(a.duration,2940);
  assert.strictEqual(a.maxDepth,18.3);
  assert.strictEqual(a.mode,'oc-rec');
  assert.deepStrictEqual(a.gases,[{o2:32,he:0}]);
  assert.strictEqual(a.tMin,18);
  assert.strictEqual(a.fw,'1.1');
  assert.strictEqual(a.samples.length,65);                      /* a dive that takes more than one block */
  assert.deepStrictEqual(a.samples.slice(0,5).map(s=>[s.t,s.d,s.temp,!!s.deco]),
    [[10,5.1,22,false],[20,18.3,19,false],[30,12,18,true],[40,9,18,true],[50,5,20,false]]);
  assert.strictEqual(a.decoSec,20);
  assert.strictEqual(a.samples[64].t,650);

  assert.strictEqual(b.start,'2026-05-27T14:26');
  assert.strictEqual(b.maxDepth,8.71);
  assert.strictEqual(b.tMin,-2);
  /* 25 seconds at the surface: two samples at no depth, then the depth where the dive went on */
  assert.deepStrictEqual(b.samples.map(s=>[s.t,s.d]),[[10,3.65],[20,8.71],[30,0],[40,0],[50,2.36],[60,2.27]]);
  assert.strictEqual(b.samples[4].temp,undefined);

  assert.strictEqual(c.mode,'free');
  assert.strictEqual(c.gases,undefined);
  assert.strictEqual(c.duration,45);
  assert.strictEqual(c.maxDepth,6.2);

  /* stopping at a dive already in the logbook */
  io=computer();ctx=context(drv.fingerprint(T2));
  await drv.download(io,ctx);
  assert.deepStrictEqual(ctx.dives.map(d=>d.fp),[a.fp]);
  assert.deepStrictEqual(io.asked,['version','dllist','dlget 3 4']);

  /* a block with a wrong check value is refused: in the list, and in a dive */
  io=computer({corrupt:1});ctx=context(null);
  await assert.rejects(drv.download(io,ctx),/garbled/);
  io=computer({corrupt:2});ctx=context(null);
  await assert.rejects(drv.download(io,ctx),/garbled/);
  assert.strictEqual(ctx.dives.length,0);

  console.log('ok');
})().catch(e=>{console.error(e);process.exit(1)});
