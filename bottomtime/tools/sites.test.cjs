const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const sites = require('../sites.js');
const catalog = JSON.parse(fs.readFileSync(require.resolve('../sites.json')));
test('pilot excludes unresolved records and validates coordinates', () => {
  assert.equal(sites.search(catalog, '').length,196);
  assert.equal(sites.search({sites:[{name:'bad',lat:null,lon:0}]},'').length,0);
  assert.ok(sites.search(catalog,'','curacao').every(s=>s.region==='curacao'));
});
test('accent insensitive name and alias search', () => {
  const c={sites:[{id:'a',name:'Curaçao Reef',aliases:['Other name'],lat:12,lon:-68,reviewStatus:'published_unverified'}]};
  assert.equal(sites.search(c,'curacao')[0].id,'a');
  assert.equal(sites.search(c,'other')[0].id,'a');
});
test('association preserves source dive and removal restores it', () => {
  const d={site:'Original',place:'Bonaire',lat:1,lon:2};
  const linked=sites.link(d,catalog.sites[0],catalog.version);
  assert.deepEqual(sites.unlink(linked),d);
  assert.equal(linked.site,'Original');assert.equal(linked.lat,1);
  assert.equal(d.siteMatch,undefined);
  assert.equal(sites.cleanMatch({...linked.siteMatch,lat:100}),null);
});
test('links only allow web protocols',()=>{
 assert.equal(sites.url('javascript:alert(1)'),'');assert.equal(sites.url('https://example.com'),'https://example.com/');
});
test('suggestions rank destination context without choosing for the diver',()=>{
 const base={lat:12,lon:-68,reviewStatus:'published_unverified',aliases:[]};
 const c={regions:{a:'Bonaire',b:'Cozumel'},sites:[{...base,id:'a',name:'Paradise',region:'a'},{...base,id:'b',name:'Paradise',region:'b'}]};
 const d={site:'Paradise',place:'Cozumel, Mexico'};
 assert.deepEqual(sites.suggest(c,d).map(s=>s.id),['b','a']);assert.equal(d.siteMatch,undefined);
});
test('changing catalog results invalidates cached map pin labels',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 const body=html.match(/function catalogRefresh\(fit=false\)\{([^\n]+)\}/)[1];
 const state={sig:'old-label',sel:'old-site'};
 new Function('MAPV','catalogMapData','catalogPanel','mapPaint','mapFit',`let fit=false;${body}`)(state,()=>({groups:[]}),()=>{},()=>{},()=>{});
 assert.equal(state.sig,'');
});
test('map uses recorded GPS before linked site and does not borrow a linked site for another dive',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 const geo=html.slice(html.indexOf('function siteGeo(d){'),html.indexOf('const MAPICO='));
 const a={id:'a',start:'2026-12-01T10:00',site:'Shale',siteMatch:{id:'site-a',name:'Shale Island',lat:36.6,lon:-121.8}};
 const b={id:'b',start:'2026-12-01T13:00'};
 const {siteGeo,mapData}=new Function('sorted','disc','discNow','dObj','GAZ','GAZ_RX','fmtLL',geo+';return {siteGeo,mapData};')(()=>[a,b],()=> 'scuba',()=> 'scuba',s=>new Date(s),[],[],()=> 'Recorded GPS');
 assert.equal(siteGeo(a).siteId,'site-a');
 assert.deepEqual(siteGeo({...a,lat:1,lon:2}),{lat:1,lon:2,label:'Recorded GPS'});
 assert.equal(mapData().groups[0].dives.length,1);assert.equal(mapData().trips[0][0].id,'b');
});
test('UDDF keeps same-named sites separate and retains original coordinates',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 const code=html.slice(html.indexOf('function toUDDF(){'),html.indexOf('/* ============ charts'));
 const ds=[{id:'a',site:'Paradise',place:'Bonaire',lat:1,lon:2,start:'2026-12-01T10:00',gases:[]},{id:'b',site:'Paradise',place:'Cozumel',lat:3,lon:4,start:'2026-12-02T10:00',gases:[],siteMatch:{id:'cozumel-paradise'}}];
 const xml=new Function('sorted','diveNums','esc','uddfExtra',code+';return toUDDF();')(()=>ds,()=>new Map([['a',1],['b',2]]),String,()=> '');
 assert.equal((xml.match(/<site id=/g)||[]).length,2);
 assert.equal((xml.match(/<name>Paradise<\/name>/g)||[]).length,2);
 assert.ok(xml.includes('<latitude>1</latitude><longitude>2</longitude>'));
 assert.ok(xml.includes('<latitude>3</latitude><longitude>4</longitude>'));
});
test('catalog loading shares requests and recovers after a failed load',async()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 const code=html.slice(html.indexOf('async function catalogLoad(){'),html.indexOf('function catalogRows(){'));
 const state={data:null,pending:null,error:false};let count=0;
 const load=new Function('CAT','fetch',code+';return catalogLoad;')(state,async()=>{count++;return count===1?{ok:false}:{ok:true,json:async()=>catalog}});
 assert.equal(await load(),null);assert.equal(state.error,true);assert.equal(state.pending,null);
 const results=await Promise.all([load(),load()]);assert.equal(count,2);assert.equal(results[0],catalog);assert.equal(results[1],catalog);assert.equal(state.error,false);
});
