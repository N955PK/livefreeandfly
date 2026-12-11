const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const sites = require('../sites.js');
const catalog = JSON.parse(fs.readFileSync(require.resolve('../sites.json')));
test('pilot excludes unresolved records and validates coordinates', () => {
  assert.equal(sites.search(catalog, '').length,353);   // every bundled record; some are a second listing of a site already there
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
test('map uses recorded GPS before linked site and does not borrow a linked site for another dive',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 const geo=html.slice(html.indexOf('function siteGeo(d){'),html.indexOf('const MAPICO='));
 const a={id:'a',start:'2026-12-01T10:00',site:'Shale',siteMatch:{id:'site-a',name:'Shale Island',lat:36.6,lon:-121.8}};
 const b={id:'b',start:'2026-12-01T13:00'};
 const {siteGeo,mapData,placeGroups}=new Function('sorted','disc','discNow','dObj','GAZ','GAZ_RX','fmtLL','siteOfficial',geo+';return {siteGeo,mapData,placeGroups};')(()=>[a,b],()=> 'scuba',()=> 'scuba',s=>new Date(s),[],[],()=> 'Recorded GPS',()=>'');
 assert.equal(siteGeo(a).siteId,'site-a');
 assert.deepEqual(siteGeo({...a,lat:1,lon:2}),{lat:1,lon:2,label:'Recorded GPS'});
 assert.equal(mapData().groups[0].dives.length,1);assert.equal(mapData().trips[0][0].id,'b');
 assert.equal(siteGeo({...a,siteMatch:{...a.siteMatch,regionName:'Monterey'}}).place,'Monterey');
 const merged=placeGroups([{label:'Reef A',place:'Curaçao',lat:12,lon:-69,dives:[1]},{label:'Curaçao',place:'Curaçao',lat:12.2,lon:-69,dives:[2,3,4]},{label:'Kona',lat:19,lon:-156,dives:[5]}]);
 assert.deepEqual(merged.map(g=>[g.label,g.dives.length]),[['Curaçao',4],['Kona',1]]);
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
 const code=html.slice(html.indexOf('async function catalogLoad(){'),html.indexOf('function catRegs(){'));
 const state={data:null,pending:null,error:false};let count=0;
 const load=new Function('CAT','fetch',code+';return catalogLoad;')(state,async()=>{count++;return count===1?{ok:false}:{ok:true,json:async()=>catalog}});
 assert.equal(await load(),null);assert.equal(state.error,true);assert.equal(state.pending,null);
 const results=await Promise.all([load(),load()]);assert.equal(count,2);assert.equal(results[0],catalog);assert.equal(results[1],catalog);assert.equal(state.error,false);
});
test('a dive is matched to a site only inside its own destination',()=>{
 const base={lat:12,lon:-68,reviewStatus:'published_unverified',aliases:[]};
 const c={regions:{a:'Bonaire',b:'Cozumel'},sites:[{...base,id:'a',name:'Paradise',region:'a'},{...base,id:'b',name:'Paradise',region:'b',lat:20,lon:-87},{...base,id:'c',name:'Playa Cas Abao',region:'a'},{...base,id:'d',name:'Saba',region:'a'}]};
 assert.equal(sites.match(c,{site:'Paradise'}).sure,null);
 assert.equal(sites.match(c,{site:'Paradise',place:'Cozumel, Mexico'}).sure.id,'b');
 assert.equal(sites.match(c,{site:'Paradise, Bonaire'}).sure.id,'a');
 assert.equal(sites.match(c,{site:'Paradise'},['a']).sure.id,'a');
 assert.equal(sites.match(c,{site:'Paradise',lat:20.01,lon:-87}).sure.id,'b');
 assert.deepEqual(sites.match(c,{site:'Cas Abeo',place:'Bonaire'}).maybe.map(s=>s.id),['c']);
 assert.deepEqual(sites.match(c,{site:'Sara',place:'Bonaire'}),{sure:null,maybe:[]});
});
test('a site listed twice by two sources is one match, and its other names count',()=>{
 const base={lat:12.37,lon:-69.15,reviewStatus:'published_unverified',region:'a'};
 const c={regions:{a:'Curaçao'},sites:[{...base,id:'x',name:'Playa Kalki',aliases:['Alice in Wonderland']},{...base,id:'y',name:'Playa Kalki / Alice in Wonderland',aliases:[],links:[{url:'https://example.com'}]}]};
 assert.equal(sites.match(c,{site:'Alice in Wonderland',place:'Curacao'}).sure.id,'y');
 assert.equal(sites.match(c,{site:'Playa Kalki',place:'Curacao'}).sure.id,'x');
});
test('linking keeps the destination name with the link and changes nothing else',()=>{
 const d={site:'Mine',place:''},linked=sites.link(d,catalog.sites[0],catalog.version,'Bonaire');
 assert.equal(linked.siteMatch.regionName,'Bonaire');assert.equal(linked.place,'');assert.deepEqual(sites.unlink(linked),d);
});
test('a dive with no place is offered the one known site that carries its name, and nothing when the name is shared',()=>{
 const base={lat:12.3,lon:-69.1,reviewStatus:'published_unverified'};
 const c={regions:{a:'Curaçao',b:'Bonaire'},sites:[{...base,id:'w',name:'Black Sand Wreck',aliases:['Pretu'],region:'a'},{...base,id:'p1',name:'Paradise',region:'a'},{...base,id:'p2',name:'Paradise',region:'b'}]};
 assert.deepEqual(sites.match(c,{site:'Black Sand Wreck'}),{sure:null,maybe:[c.sites[0]]});
 assert.deepEqual(sites.match(c,{site:'Pretu'}).maybe.map(s=>s.id),['w']);
 assert.deepEqual(sites.match(c,{site:'Paradise'}),{sure:null,maybe:[]});
});

test('a one-letter spelling difference is offered for review within the right region',()=>{
 const match=sites.match(catalog,{site:'Playa Lugun, Curacao',place:''});
 assert.equal(match.sure,null);
 assert.ok(match.maybe.some(site=>site.id==='odm:uoixlb'));
});
test('Undo puts dives and your sites back as they were and saves them',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8'),a=html.indexOf('const snapDives='),z=html.indexOf("toast('Undone')}",a)+16;
 assert.ok(a>0&&z>a);
 const S={dives:[{id:'a',site:'Old',_u:1},{id:'b',site:'Gone',_u:1}],sites:[{id:'s',name:'Reef',lat:1,lon:2,_u:1}]};let saved=0,saw=[];
 const {snapDives,undoTo}=new Function('S','touch','save','noteSeen','render','$','ACT','openSheet','siteMatchesSheet','toast',html.slice(a,z)+';return {snapDives,undoTo};')(
   S,o=>{o._u=(o._u||0)+1;return o},()=>{saved++;saw.push(JSON.stringify(S));return true},()=>{},()=>{},()=>null,{},()=>{},()=>'',()=>{});
 const before=snapDives(['a','b']);
 S.dives=[{...S.dives[0],site:'New'}];S.sites[0].name='Renamed';   // one dive changed, one deleted, a site renamed
 undoTo(before);
 assert.deepEqual(S.dives.map(d=>[d.id,d.site]).sort(),[['a','Old'],['b','Gone']]);
 assert.equal(S.sites[0].name,'Reef');
 assert.equal(saved,1);assert.match(saw[0],/"Old"/);   // what was put back was saved, not only shown
 assert.ok(S.dives.every(d=>d._u>1));   // newer than the change it undoes, so sync keeps it
});
