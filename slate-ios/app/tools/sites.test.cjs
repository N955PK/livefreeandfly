const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const sites = require('../sites.js');
const catalog = JSON.parse(fs.readFileSync(require.resolve('../sites.json')));
test('pilot excludes unresolved records and validates coordinates', () => {
  assert.equal(sites.search(catalog, '').length,469);   // every bundled record; some are a second listing of a site already there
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
 const apart=placeGroups([{label:'A',place:'Pacific',lat:20.8,lon:-156.6,dives:[1]},{label:'B',place:'Pacific',lat:-17.6,lon:-149.5,dives:[2]}]);
 assert.deepEqual(apart.map(g=>[g.lat,g.lon]),[[20.8,-156.6],[-17.6,-149.5]]);   // one name, far apart: two places, not one out at sea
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
 const state={data:null,pending:null,error:false};let count=0;const seen=[];
 const load=new Function('CAT','fetch','catMoved',code+';return catalogLoad;')(state,async url=>{if(url==='site-guides.json')return {ok:false};count++;return count===1?{ok:false}:{ok:true,json:async()=>catalog}},c=>seen.push(c));
 assert.equal(await load(),null);assert.equal(state.error,true);assert.equal(state.pending,null);
 const results=await Promise.all([load(),load()]);assert.equal(count,2);assert.equal(results[0],catalog);assert.equal(results[1],catalog);assert.equal(state.error,false);assert.deepEqual(seen,[catalog]);
});
test('a site the list had twice: dives linked to the one removed move to the one kept, and its id still finds it',()=>{
 const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 const code=html.slice(html.indexOf('const catSite='),html.indexOf('const catGuide='));
 const kept={id:'odm:keep',name:'Cedar Pass',region:'cozumel',lat:20.36,lon:-87.03,role:'source_site_point',quality:'published_unverified',sourceUrl:'https://example.com/k',reviewStatus:'published_unverified'};
 const c={sites:[kept],moved:{'osm:gone':'odm:keep'}};
 const d1={id:'1',site:'Paso El Cedral',_u:5,siteMatch:{id:'osm:gone',name:'Paso El Cedral Reef',region:'cozumel',regionName:'Cozumel',lat:20.31,lon:-87.03,confirmedAt:'2026-01-01T00:00:00.000Z',version:'v'}};
 const d2={id:'2',site:'Other',_u:5,siteMatch:{id:'odm:other',name:'Other',region:'cozumel',lat:20,lon:-87}};
 const S={dives:[d1,d2]};let saves=0;
 const api=new Function('CAT','S','SlateSites','touch','save',code+';return {catSite,catMoved};')({data:c},S,sites,o=>{o._u++;return o},()=>saves++);
 api.catMoved(c);
 assert.equal(d1.siteMatch.id,'odm:keep');assert.equal(d1.siteMatch.name,'Cedar Pass');assert.equal(d1.siteMatch.lat,20.36);
 assert.equal(d1.siteMatch.confirmedAt,'2026-01-01T00:00:00.000Z');assert.equal(d1.site,'Paso El Cedral');assert.equal(d1._u,6);
 assert.equal(d2.siteMatch.id,'odm:other');assert.equal(d2._u,5);assert.equal(saves,1);
 assert.equal(api.catSite('osm:gone'),kept);assert.equal(api.catSite('odm:keep'),kept);assert.equal(api.catSite('nope'),null);
 api.catMoved(c);assert.equal(saves,1);   // once moved, nothing more to do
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
test('local, Spanish, Dutch, and older names link a dive to its site, and a site listed twice is listed once',()=>{
 const id=(site,place)=>{const m=sites.match(catalog,{site,place});return m.sure&&m.sure.name};
 assert.equal(id('Paso del Cedral','Cozumel'),'Cedar Pass');
 assert.equal(id('Garganta del Diablo','Cozumel'),'Punta Sur - Devil’s Throat');
 assert.equal(id('Palancar Ladrillos','Cozumel'),'Palancar Bricks');
 assert.equal(id('Kabes di Baranka','Curacao'),'Beacon Point');
 assert.equal(id('Santu Pretu','Curacao'),'Black Sand Wreck');
 assert.equal(id('Blauwe Kamer','Curacao'),'Blue Room');
 assert.equal(id('Ol Blue','Bonaire'),'Tolo');
 assert.equal(id('Waf di Playa','Bonaire'),'Town Pier');
 assert.equal(id('Casino Point','Catalina'),'Avalon Dive Park');
 for(const [from,to] of Object.entries(catalog.moved)){
  assert.ok(!catalog.sites.some(s=>s.id===from),from);assert.ok(catalog.sites.some(s=>s.id===to),to)}
 assert.ok(Object.keys(catalog.moved).length>=5);
});

test('Pacific logbook names resolve by island and keep nearby features distinct',()=>{
  const match=(site,place)=>sites.match(catalog,{site,place}).sure;
  for(const name of ['Puʻu Kekaʻa','Puu Kekaa',"Pu'u Keka'a",'Black Rock']){
    assert.equal(match(name,'Maui').name,'Black Rock');
    assert.equal(match(name,'Maui').region,'maui');
  }
  assert.equal(match('Black Rock','Curaçao').region,'curacao');
  assert.equal(match('Black Rock',''),null);
  assert.equal(match('Mala Pier','Maui').name,'Mala Wharf');
  assert.equal(match('Golden Arches','Hawaii Island').region,'hawaii-island');
  assert.equal(match('White Valley','Tahiti').name,'La Vallée Blanche');
  assert.equal(match('Aquarium de Faʻaʻā','Tahiti').name,'L’Aquarium');
  assert.equal(match('Arue Rift','Tahiti').name,'La Faille d’Arue');
  assert.equal(match('Pomare Rift','Tahiti').name,'La Faille Pōmare');
  assert.equal(match('La Faille St Etienne','Tahiti').name,'La Faille Saint-Étienne');
  assert.equal(match('Tombant Saint Etienne','Tahiti').name,'Le Tombant Saint-Étienne');
});

test('Belize sites and aliases resolve within their own reef',()=>{
  const belize=sites.search(catalog,'Belize');
  assert.ok(belize.length>0);
  for(const s of belize){
    const place=catalog.regions[s.region];
    for(const site of [s.name,...s.aliases]){
      assert.equal(sites.match(catalog,{site,place}).sure?.id,s.id,site);
    }
  }
  const match=(site,place)=>sites.match(catalog,{site,place}).sure;
  assert.equal(match('Gran Agujero Azul','Belize').name,'Great Blue Hole');
  assert.equal(match('M/V Transfer','Lighthouse Reef').name,'MV Transfer');
  assert.equal(match('Tuffy Rocks','Ambergris Caye').name,'San Pedro Canyons');
  assert.equal(match('Front Porch','Belize').region,'turneffe-atoll');
  assert.equal(match('Front Porch','Bonaire').region,'bonaire');
  assert.equal(match('Front Porch',''),null);
});
test('the two Belize Aquariums need reef context',()=>{
  for(const site of ['Aquarium','The Aquarium']){
    const a=sites.match(catalog,{site,place:'Lighthouse Reef, Belize'}).sure;
    const b=sites.match(catalog,{site,place:"Glover's Reef, Belize"}).sure;
    assert.equal(a.region,'lighthouse-reef');
    assert.equal(b.region,'glovers-reef');
    assert.notEqual(a.id,b.id);
    const m=sites.match(catalog,{site,place:'Belize'});
    assert.equal(m.sure,null);
    assert.equal(sites.match(catalog,{site,place:'Belize'},[a.region]).sure,null);
    assert.equal(sites.match(catalog,{site,place:'Belize',lat:b.lat,lon:b.lon}).sure.id,b.id);
    assert.deepEqual(new Set(m.maybe.map(s=>s.id)),new Set([a.id,b.id]));
  }
});
test('the wall, the shallows, and the deep end of one reef are different dives',()=>{
 const m=(site)=>sites.match(catalog,{site,place:'Cozumel'});
 assert.equal(m('Santa Rosa Wall').sure.name,'Santa Rosa Wall');
 assert.equal(m('Santa Rosa Shallows').sure.name,'Santa Rosa Shallows');
 const both=m('Santa Rosa');assert.equal(both.sure,null);assert.deepEqual(both.maybe.map(s=>s.name).sort(),['Santa Rosa Shallows','Santa Rosa Wall']);
 assert.equal(m('Colombia Deep').sure.name,'Colombia Deep');assert.equal(m('Colombia Shallows').sure.name,'Colombia Shallows');
 assert.ok(!m('Colombia Wall').maybe.some(s=>/Shallows|Deep/.test(s.name)));
 assert.notEqual((m('San Francisco Shallows').sure||{}).name,'San Francisco Wall');
});
test('Azores sites resolve by island, by their Portuguese and English names',()=>{
  const match=(site,place)=>sites.match(catalog,{site,place}).sure;
  assert.equal(match('Dori','São Miguel, Azores').region,'sao-miguel');
  assert.equal(match('Dori wreck','Sao Miguel').name,'Dori');
  assert.equal(match('Slavonia','Flores, Azores').region,'flores');
  assert.equal(match('Dollabarat','Santa Maria, Azores').region,'santa-maria');
  assert.equal(match('Ilheu de Vila Franca','Azores').region,'sao-miguel');
  assert.equal(match('LST 228','Terceira').name,'USS LST-228');
  assert.ok(sites.search(catalog,'','pico').every(s=>s.region==='pico'));
  assert.equal(catalog.groups.faial,'Azores');assert.equal(catalog.countries.faial,'Azores');
  for(const s of catalog.sites.filter(s=>catalog.groups[s.region]==='Azores'))
    for(const site of [s.name,...s.aliases])assert.equal(sites.match(catalog,{site,place:catalog.regions[s.region]}).sure?.id,s.id,site);
});
test('San Juan search finds five distinct Curaçao sites', () => {
  const hits = sites.search(catalog, 'San Juan', 'curacao');
  assert.deepEqual(hits.map(s=>s.name), ['Playa Chiki','Playa Largu','Playa Manzaliña','Playa San Juan','Playa Shon Mosa']);
  assert.equal(new Set(hits.map(s=>[s.lat,s.lon].join(','))).size,5);
  assert.equal(sites.search(catalog,'Boka Grandi','curacao')[0].name,'Playa San Juan');
});
test('offline island paths and labels use the same coordinates as Explore', () => {
  const areas = require('../maps/index.json');
  for(const site of sites.search(catalog)){
    const [lat,lon]=site.at||[site.lat,site.lon];
    const matches=Object.values(areas).filter(([w,s,e,n])=>lon>=w && lon<=e && lat>=s && lat<=n);
    assert.equal(matches.length,1,site.name);
  }
  for (const [key,bounds] of Object.entries(areas)) {
    const data = require('../maps/'+key+'.json');
    assert.deepEqual(data.bounds,bounds);
    const {bounds:[west,south,east,north],paths,labels,coastline} = data;
    assert.ok(!paths.coastline && coastline.endsWith('z'));
    for (const ring of coastline.slice(0,-1).split('z')) {
      const offsets=ring.match(/-?\d+/g).map(Number);
      assert.ok(offsets.length>=8 && offsets.length%2===0);
      let x=0,y=0;
      for(let i=0;i<offsets.length;i+=2){
        x+=offsets[i];y+=offsets[i+1];
        assert.ok(x>=0 && y>=0 && west+x/1e6<=east && south+y/1e6<=north);
      }
      assert.deepEqual([x,y],offsets.slice(0,2));
    }
    assert.ok(paths.local?.length && paths.access?.length);
    for (const layer of Object.keys(paths)) {
      assert.ok(paths[layer].length);
      for (const line of paths[layer]) {
        assert.ok(line.length>=4 && line.length%2===0);
        assert.ok(line.every(Number.isSafeInteger));
        for(let i=0;i<line.length;i+=2){
          assert.ok(line[i]>=0 && line[i]<=Math.round((east-west)*1e5),key);
          assert.ok(line[i+1]>=0 && line[i+1]<=Math.round((north-south)*1e5),key);
        }
      }
    }
    assert.ok(labels.length);
    if(key==='curacao'||key==='bonaire')assert.ok(labels.some(([,name])=>name===(key==='curacao'?'Willemstad':'Kralendijk')));
    assert.ok(labels.every(([,name,x,y])=>name && west<=x && x<=east && south<=y && y<=north));
    if(key!=='curacao' && key!=='bonaire')continue;
    const near = sites.search(catalog,'',key).some(s=>paths.major.some(line=>
      Math.hypot(s.lon-west-line[0]/1e5,s.lat-south-line[1]/1e5)<.01));
    assert.ok(near,key);
  }
});

test('offline lake paths are closed, with search points inside their bounds', () => {
  const {lakes,globe}=require('../lakes.json');
  assert.ok(globe.endsWith('z'));
  for(const {bounds:[w,s,e,n],name,lat,lon,d} of lakes){
    assert.ok(w<=lon&&lon<=e&&s<=lat&&lat<=n,name);
    assert.ok(d.startsWith('M')&&d.endsWith('z'),name);
  }
  for(const name of ['Lake Pend Oreille','Lake Superior','Lake Tahoe','Lake Baikal','Lake Victoria']){
    assert.ok(lakes.some(l=>l.name===name),name);
  }
});

test('Lake Pend Oreille follows the waterfront in Sandpoint', () => {
  const lake=require('../lakes.json').lakes.find(l=>l.name==='Lake Pend Oreille');
  const wet=(lon,lat)=>{
    let inside=false;
    for(const ring of lake.d.slice(0,-1).split('z')){
      const steps=ring.match(/-?\d+/g).map(Number),points=[];
      let x=0,y=0;
      for(let i=0;i<steps.length;i+=2){
        x+=steps[i];y+=steps[i+1];points.push([x/1e5-180,84-y/1e5]);
      }
      let [a,b]=points.at(-1);
      for(const [c,d] of points){
        if((b>lat)!==(d>lat)&&lon<a+(lat-b)*(c-a)/(d-b))inside=!inside;
        a=c;b=d;
      }
    }
    return inside;
  };
  assert.equal(wet(-116.5535,48.2766),false);
  assert.equal(wet(-116.535,48.265),true);
  assert.equal(wet(lake.lon,lake.lat),true);
});

function buddyImportLog(copy){
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const section=(start,end)=>html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)));
  const code=[
    section('function samePart(', '\n'),section('const diveAlike=', 'function importGear('),
    section('function mergeDives(', 'function parseUDDF('),section('function borrowedOwner(', 'function grpProfiles('),
    section('const buddyList=', 'function setLoggedBuddies('),section('function buddyDiveSamples(', 'async function buddyDiveLook('),
    section('const startMin=', '\n'),section('const dcInLog=', '\n')
  ].join('\n');
  return new Function('S',`
    let CELE=false;
    const PROFILE_KEY=/^[a-z0-9_]{3,20}$/,BUD={divers:new Map()},dObj=s=>new Date(s);
    const touch=()=>{},clearAC=()=>{},save=()=>true,ME=()=>null;
    ${code}
    return {mergeDives,dcInLog,dives:S.dives}
  `)({dives:[copy]});
}

test('own upload replaces the borrowed recording once and credits the sender even when listed second',()=>{
  const sender={id:'zoe',name:'Zoe Park'},other={id:'lee',name:'Lee Rose'};
  const copy={id:'shared',src:'buddy',start:'2026-05-20T10:15',duration:47,maxDepth:22,
    profile:[[0,0],[600,22],[2820,0]],buddyProf:1,profBy:sender,slateBuddies:[other,sender],
    notes:'Reef',feedId:'post',photos:['photo'],buddyTraces:[{...other,samples:[[0,0],[60,8]]}]};
  const own={id:'computer',src:'fit',start:'2026-05-20T10:17',duration:46,maxDepth:19,profile:[[0,0],[600,19],[2760,0]]};
  for(const src of ['buddy','manual']){
    const log=buddyImportLog({...copy,src});
    assert.equal(log.dcInLog(copy.start,copy.id),false);
    assert.deepEqual(log.mergeDives([own]).ids,['shared']);
    assert.equal(log.mergeDives([own]).skip,1);
    assert.equal(log.dives.length,1);
    const d=log.dives[0];
    for(const k of ['start','duration','maxDepth','profile','src'])assert.deepEqual(d[k],own[k]);
    for(const k of ['notes','photos','feedId','slateBuddies'])assert.deepEqual(d[k],copy[k]);
    assert.ok(!d.buddyProf&&!d.profBy);
    assert.deepEqual(d.buddyTraces.map(t=>t.id),['lee','zoe']);
    assert.deepEqual(d.buddyTraces[1].samples,copy.profile);
    assert.ok(log.dcInLog(own.start,own.id));
  }
});

test('received summaries allow a computer download and unrelated dives stay separate',()=>{
  const copy={id:'copy',src:'buddy',start:'2026-05-20T10:15',duration:47,maxDepth:22};
  const log=buddyImportLog(copy);
  assert.equal(log.dcInLog(copy.start),false);
  log.mergeDives([{...copy,id:'later',src:'fit',start:'2026-05-20T14:00'}]);
  assert.equal(log.dives.length,2);
  assert.equal(log.dives[0],copy);
  log.mergeDives([{...copy,id:'own',src:'fit',profile:[[0,0],[600,22],[2820,0]]}]);
  assert.equal(log.dives.length,2);
  assert.equal(log.dives[0].src,'fit');
  assert.equal(log.dives[0].buddyTraces,undefined);
});

test('dive phases distinguish gradual slopes from level swimming at 3 ft/min', () => {
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const code=html.slice(html.indexOf('function phaseRuns('),html.indexOf('function rateCard('));
  const phases=new Function(code+';return phaseRuns')();
  for(const t of [[0,7,12,33,47,60], [0,60], Array.from({length:61},(_,i)=>i)]){
    for(const speed of [-6,-3,0,3,6]){
      const depth=t.map(s=>15+speed*0.3048*s/60);
      assert.deepEqual(phases({t,depth}),[{c:speed>3?'d':speed< -3?'a':'l',s:0,e:60}]);
    }
  }
  const t=Array.from({length:421},(_,i)=>i);
  assert.deepEqual(phases({t,depth:t.map(s=>(90-s/7)*0.3048)}),[{c:'a',s:0,e:420}]);
  assert.deepEqual(phases({t,depth:t.map(s=>12+0.1*Math.sin(s))}),[{c:'l',s:0,e:420}]);
  assert.deepEqual(phases({t:[0,5,10],depth:[0,.2,.3]}),[]);
});

test('every critter has sourced text and badges reference known hazards and assessments',()=>{
  const guide=require('../life/guide.json'),{species}=require('../life/species.json');
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const {hazards,precautions,sources,alerts}=new Function(html.slice(html.indexOf('const HAZARDS='),html.indexOf('function hazardArt'))+';return {hazards:HAZARDS,precautions:PRECAUTIONS,sources:CARE_SOURCES,alerts:STING_ALERTS}')();
  assert.deepEqual(Object.keys(hazards).sort(),Object.keys(precautions).sort());
  for(const [kind,blocks] of Object.entries(precautions)){
    assert.equal(blocks[0][0],'Precautions');
    assert.ok(blocks[0][2].trim()&&blocks[1][2].trim(),kind);
    for(const [,id,...text] of blocks){
      assert.match(sources[id][1],/^https:\/\//);
      const lines=id===alerts[0]?alerts.slice(1):text;
      assert.ok(lines.length&&lines.every(t=>t.trim()&&!/https?:|Triple Zero/.test(t)),kind);
    }
  }
  assert.match(JSON.stringify(precautions.ray),/do not try to take it out/);
  assert.match(JSON.stringify(precautions.cone),/pressure bandage/);
  assert.match(JSON.stringify(precautions.coral),/Rinse with seawater/);
  assert.deepEqual(Object.keys(guide).sort(),species.map(x=>x.s).sort());
  for(const [name,g] of Object.entries(guide)){
    assert.ok(g.paragraphs.length&&g.paragraphs.every(p=>p.trim()&&!/\[\[|\{\{/.test(p)),name);
    assert.ok(Number.isInteger(g.rev)||g.noaa==='hawksbill-turtle',name);
    if(g.hazard)assert.ok(hazards[g.hazard]?.length===3,name);
    if(g.status){
      assert.match(g.status,/^(LC|NT|VU|EN|CR|EW|EX|DD)$/);
      assert.match(g.assessment,/^\d+\/\d+$/);
    }
  }
  assert.equal(guide['Aetobatus narinari'].hazard,'ray');
  assert.equal(guide['Eretmochelys imbricata'].status,'CR');
});

test('marine hazards use specific species and distinguish electric rays from stingrays',()=>{
  const guide=require('../life/guide.json');
  const matches={
    spinyShark:['Heterodontus francisci','Squalus suckleyi'],
    trigger:['Balistoides viridescens','Rhinecanthus aculeatus'],
    barracuda:['Sphyraena barracuda'],
    crown:['Acanthaster solaris'],
    electric:['Narcine bancroftii','Tetronarce californica']
  };
  for(const [hazard,names] of Object.entries(matches)){
    for(const name of names)assert.equal(guide[name].hazard,hazard,name);
  }
  assert.notEqual(guide['Sphyraena argentea'].hazard,'barracuda');
  assert.notEqual(guide['Melichthys niger'].hazard,'trigger');
  assert.equal(guide['Aetobatus narinari'].hazard,'ray');
});

test('map zoom retraces its path above the sheet across the date line',()=>{
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const code=html.slice(html.indexOf('function mapWidth('),html.indexOf('function mapClamp('))+html.slice(html.indexOf('function mapFlyTo('),html.indexOf('/* the travels played back'));
  const m={cx:7100,cy:1500,w:2000,t:0,gm:1};
  let frame,reduce=false;
  const fly=new Function('$','GLK','EXPLORE_MIN','MAPV','MW','performance','requestAnimationFrame','mapPaint','matchMedia',code+';return mapFlyTo')(
    ()=>({clientWidth:390,clientHeight:844}),920,.05,m,7200,{now:()=>0},fn=>frame=fn,()=>{},()=>({matches:reduce}));
  const aim={x:100,y:1300,cx:100,cy:1301,w:5};
  const path=[];
  fly(aim);
  let distance=Infinity;
  for(let t=0;t<=540;t+=10){
    frame(t);
    path.push([m.cx,m.cy,m.w]);
    const d=Math.hypot((7300-m.cx)/m.w,(1300-m.cy)/m.w+.2);
    assert.ok(d<=distance+1e-9);
    distance=d;
  }
  assert.equal(distance,0);
  fly({cx:7100,cy:1500,w:7200}); // clamped to the starting globe width
  for(let t=0;t<=540;t+=10){
    frame(t);
    const [x,y,w]=path.pop();
    assert.ok(Math.hypot(m.cx-x,m.cy-y,m.w-w)<1e-8);
  }
  reduce=true;
  fly({...aim,w:1});
  assert.equal(m.w,1);
  fly({cx:7100,cy:1500,w:7200});
  assert.equal(m.w,2000);
});

test('fatality warnings preserve species and injury qualifiers', () => {
  const guide = JSON.parse(fs.readFileSync(require.resolve('../life/guide.json')));
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const severity = new Function(html.slice(html.indexOf('function lifeSeverity('),
    html.indexOf('function lifePhoto(')) + ';return lifeSeverity')();
  assert.equal(guide['Chironex fleckeri'].hazard, 'box');
  assert.equal(severity('box'), 'May be fatal');
  assert.equal(severity('jelly'), '');
  assert.equal(severity('spinyShark'), '');
  const sharks = require('../life/species.json').species.filter(x => guide[x.s]?.hazard === 'shark');
  assert.ok(sharks.some(x => x.c === 'Nurse Shark'));
  assert.deepEqual(sharks.filter(x => severity('shark', x.s)).map(x => x.c).sort(), [
    'Blue Shark', 'Bull Shark', 'Galápagos Shark', 'Great White Shark',
    'Grey Reef Shark', 'Oceanic Whitetip Shark', 'Shortfin Mako', 'Tiger Shark'
  ]);
  assert.equal(severity('shark', 'Sphyrna spp.'), '');
  assert.equal(severity('barracuda'), 'Severe bites may be fatal');
  assert.equal(severity('manowar', 'Physalia physalis'), 'May be fatal');
  assert.equal(severity('manowar', 'Physalia utriculus'), '');
  assert.equal(severity('ray'), 'Deep punctures may be fatal');
  assert.equal(severity('crown'), 'Severe allergic reactions may be fatal');
});

test('alternate critter names resolve to existing sightings without renaming the card',()=>{
  const data=require('../life/species.json'),guide=require('../life/guide.json');
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const {lifeHit,lifeAlias}=new Function('SlateSites','LIFE',
    html.slice(html.indexOf('function lifeTerms('),html.indexOf("/* The guide's region"))+
    ';return {lifeHit,lifeAlias}')(sites,{data,guide});
  for(const x of data.species){
    for(const alias of guide[x.s].aliases||[])assert.ok(lifeHit(x,alias),alias);
    assert.equal(lifeAlias(x,x.c),'');
  }
  for(const [q,id] of [['Picasso triggerfish',83884],['balloonfish',49269],['banded sea krait',68343],['sea wasp',321669]]){
    const hits=data.species.filter(x=>lifeHit(x,q));
    assert.deepEqual(hits.map(x=>x.id),[id]);
    assert.equal(lifeAlias(hits[0],q),q);
  }
  for(const [q,id] of [['green moray eel', 'Gymnothorax funebris'],['gray reef shark','Carcharhinus amblyrhynchos'],['yellow surgeonfish','Zebrasoma flavescens']])
    assert.ok(lifeHit(data.species.find(x=>x.s===id),q));
});

test('new hazard cards distinguish ingestion, contact, and bite risks',()=>{
  const data=require('../life/species.json'),guide=require('../life/guide.json');
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const severity=new Function(html.slice(html.indexOf('function lifeSeverity('),html.indexOf('function lifePhoto('))+';return lifeSeverity')();
  const hazards={Acanthuridae:'surgeon',Siganidae:'rabbit',Tetraodontidae:'puffer',Diodontidae:'porcupine'};
  for(const x of data.species){
    const expected=hazards[data.fam[x.f]?.[0]];
    if(expected)assert.equal(guide[x.s].hazard,expected,x.s);
    const risk=severity(guide[x.s].hazard,x.s);
    assert.equal(risk==='Consumption may be fatal',['puffer','porcupine'].includes(expected),x.s);
  }
  const ranges=require('../life/range.json').species;
  for(const [k,ids] of Object.entries({stone:[64490,64491],blueRing:[199917,372111],seaSnake:[35164,68343],irukandji:[632189],flower:[319375]})){
    for(const id of ids){
      const x=data.species.find(x=>x.id===id);
      assert.equal(guide[x.s].hazard,k);
      assert.equal(severity(k,x.s),k==='flower'?'':'May be fatal');
      assert.ok(x.by&&x.photoId&&ranges[id][1]);
      for(const size of ['img','thumb'])assert.ok(fs.statSync(require.resolve('../life/'+size+'/'+id+'.webp')).size);
    }
  }
});

test('Save Plan emits numbered pages that SlatePDFMaker can capture',()=>{
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const render=new Function('planCalc','planLoad','planRows','planProfile','planSummary','planTable','planSiNote','plNo','esc','pv','pu','fDate',
    src.slice(src.indexOf('function pdfSheetCss('),src.indexOf('async function planPdf('))+';return planPdfHtml');
  for(const n of [0,1,4]){
    const dives=Array.from({length:n},()=>({}));
    const html=render(()=>({dives,gf:{hi:85},res:50}),()=>({dives,gas:21}),
      (c,i,print)=>{assert.equal(print,true);return '<div><dt>Gas left</dt><dd>80 bar</dd></div>'},
      ()=>'',()=>'',()=>'<table></table>',()=>'',(c,i)=>'Dive '+(i+1),String,Number,()=>'bar',()=>'Today')();
    const count=(html.match(/class="pg"/g)||[]).length;
    assert.ok(count>0);
    assert.equal((html.match(/Gas left/g)||[]).length,n);
    for(let i=1;i<=count;i++)assert.ok(html.includes('<span>'+i+' / '+count+'</span>'));
  }
});

test('logbook note continuations preserve line breaks, words, and emoji',()=>{
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  let removed=false;
  const probe={style:{},get offsetHeight(){return Array.from(this.textContent).length*20},remove(){removed=true}};
  const split=new Function('document',src.slice(src.indexOf('function lbTextPages('),src.indexOf('async function logbookHtml('))+';return lbTextPages')({createElement:()=>probe,body:{append(){}}});
  const note='Reef 🐠\n\n'+ '🐢'.repeat(80)+'\nEnd';
  const pages=split(note,200,5);
  assert.ok(pages.length>2);
  assert.equal(pages.join(''),note);
  assert.ok(pages.every(p=>p.length&&!/[\uD800-\uDBFF]$/.test(p)));
  assert.ok(removed);
});

test('printed depth levels and safety stop stay together on the left',()=>{
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const rows=new Function('PLN','imp','fD','fMin','fP',src.slice(src.indexOf('function planRows('),src.indexOf('function planLvHint('))+';return planRows')(
    {stop:5,stopMin:3},()=>false,n=>n+' m',n=>n+' min',n=>n+' bar');
  for(const custom of [false,true]){
    const run={custom,run:32,levels:[{d:20,t:15},{d:10,t:11}]};
    const [left,right]=rows({dives:[{run,depth:20,left:90,rnt:4}]},0,true).split('</dl><dl class="rows">');
    assert.match(left,/20 m.*15 min.*10 m.*11 min.*Safety stop/);
    assert.doesNotMatch(left,/Gas left|Residual nitrogen|button/);
    assert.match(right,/Dive time.*32 min.*Residual nitrogen.*Gas left/);
  }
});

test('private bookmarks merge by site ID and respect deletions and re-saving',()=>{
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const {cloudMerge,cloudSig}=new Function(src.slice(src.indexOf('const cloudSig='),src.indexOf('function queueCloud('))+';return {cloudMerge,cloudSig}')();
  const empty={dives:[],gear:[],sites:[],certs:[],tomb:[]};
  const saved={...empty,bookmarks:[{id:'c:odm:reef',_u:1},{id:'o:reef',_u:1}]};
  assert.notEqual(cloudSig(empty),cloudSig(saved));
  const unmarked={...empty,tomb:[{kind:'bookmark',id:'c:odm:reef',u:2}]};
  for(const docs of [[saved,unmarked],[unmarked,saved]]){
    const merged=cloudMerge(docs);
    assert.deepEqual(merged.bookmarks,[{id:'o:reef',_u:1}]);
    const again=cloudMerge([merged,{...empty,bookmarks:[{id:'c:odm:reef',_u:3}]}]);
    assert.equal(again.bookmarks.length,2);
    assert.deepEqual(again.tomb,[]);
  }
});

test('site excerpts identify their source, exact revision, and covered directory records',()=>{
  const excerpts=require('../site-guides.json'),seen=new Map();
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const render=new Function('esc','FT','fD',src.match(/^const lifeLink=.*$/m)[0]+src.slice(src.indexOf('const siteTexts='),src.indexOf('function siteGuide('))+';return {siteTexts,siteDescription}')(String,3.28084,m=>Math.round(m*3.28084)+' ft');
  for(const row of excerpts){
    if(row.source==='owner'){
      assert.deepEqual(row.ids,['my:boca-patrick']);
      assert.ok(row.route.drive);
    }else{
      assert.match(row.url,/^https:\/\/en\.wiki(pedia|voyage)\.org\/wiki\/[^"<>]+$/);
      assert.ok(Number.isInteger(row.revision)&&row.revision>0);
    }
    assert.ok(row.ids.length&&row.paragraphs.length);
    assert.ok(row.paragraphs.every(t=>t.trim()===t&&t.length&&!t.includes('[citation needed]')));
    if(row.ids.length>1)assert.ok(row.area);
    for(const id of row.ids){
      assert.ok(catalog.sites.some(x=>x.id===id),id);
      assert.ok(!seen.has(id),id);
      seen.set(id,row);
      render.siteTexts.set(id,row);
      const html=render.siteDescription({id});
      if(row.source==='owner'){
        assert.match(html,/Southern inlet/);
        for(const view of [html,render.siteDescription({id},true)]){
          assert.ok(view.includes('https://www.google.com/maps/dir/?api=1&destination=12.2850231%2C-69.0692794&travelmode=driving'));
        }
        for(const depth of [15,45,100])assert.ok(html.includes(depth+'&nbsp;ft'));
        assert.doesNotMatch(render.siteDescription({id},true),/site-approach/);
        assert.match(html,/OpenStreetMap contributors/);
      }else assert.ok(html.includes(row.url)&&html.includes('CC BY-SA 4.0'));
    }
  }
  const avalon=catalog.sites.find(x=>x.name==='Avalon Dive Park');
  assert.match(render.siteDescription(avalon),/>Description<\/h2>/);
  assert.match(render.siteDescription(avalon),/enter the water\.<\/p><p class="spc-copy">Common sightings/);
  assert.equal(render.siteDescription({name:avalon.name,id:'unknown'}),'');
});

test('trail combines consecutive sites by destination and preserves return visits',()=>{
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const regions={a:{key:'a',lat:12,lon:-68},b:{key:'b',lat:13,lon:-69}};
  const ds=['a','a','b','a'].map((region,i)=>({start:String(i),siteMatch:{region}}));
  const itinerary=new Function('catRegs','gReg','CAT','sorted','SlateSites',src.slice(src.indexOf('function placeGroups('),src.indexOf('const MAPICO='))+';return mapItinerary')(
    ()=>regions,()=>null,{data:{regions:{a:'Bonaire',b:'Curaçao'}}},()=>ds,sites);
  const M={groups:ds.map((d,i)=>({label:'Reef '+i,dives:[d],kind:'site'}))};
  itinerary(M);
  assert.deepEqual(M.visits.map(v=>[v.g.label,v.n,v.from,v.to]),[['Bonaire',2,'0','1'],['Curaçao',1,'2','2'],['Bonaire',1,'3','3']]);
  assert.equal(M.visits[0].g,M.visits[2].g);
  assert.equal(M.groups.length,4);
  M.groups=M.groups.slice(0,2);
  M.groups.forEach((g,i)=>Object.assign(g,{lat:47.9,lon:-116.5,own:true,kind:'own',place:i?'sandpoint':'Sandpoint',dives:[ds[i]]}));
  ds.forEach(d=>delete d.siteMatch);
  itinerary(M);
  assert.equal(M.visits.length,1);
  assert.equal(M.visits[0].n,2);
});

test('saved swell uses the local timeline at dive time only when covered',()=>{
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const block=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
  const swell=new Function('cndKeepFor',
    block('const cndAt=', 'const C16=')+
    block('function cndField(', 'const cndSwMax=')+
    block('function diveTimelineSwell(', 'function diveCond(')+
    'return diveTimelineSwell')(()=>{});
  const grid={at:Date.now(),t:['2026-05-01T09:00','2026-05-01T10:00'],
    g:[[.4,.8],[.6,1]].map(sh=>({lat:12,lon:-69,sh,sd:[90,90],sp:[7,7]}))};
  const view={lat:12,lon:-69};
  const start='2026-05-01T09:30:00';
  assert.equal(swell(grid,start,view).sh.toFixed(2),'0.70');
  assert.equal(swell(grid,start,{...view,keep:[true,false]}).sh.toFixed(2),'0.60');
  assert.equal(swell(grid,start,{...view,keep:[false,false]}),null);
  assert.equal(swell(grid,'2026-05-01T10:30:00',view),null);
  assert.equal(swell({...grid,at:0},start,view),null);
  assert.equal(swell(null,start,view),null);
});

test('Conditions legend follows the wind and swell cutoffs in both unit systems',()=>{
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const legend=new Function('imp','FT',src.slice(src.indexOf('const CNDLV='),src.indexOf('/* a field for an hour:'))+';return {cndLegend,cndLvl}');
  for(const feet of [false,true]){
    const {cndLegend,cndLvl}=legend(()=>feet,3.28084);
    const html=cndLegend();
    for(const [i,w] of [6.5,11.5,17.5].entries()){
      const s=[.5,1,2][i];
      assert.equal(cndLvl(w-.001,s-.001),i);
      assert.equal(cndLvl(w,0),i+1);
      assert.equal(cndLvl(0,s),i+1);
      assert.ok(html.includes('<td>'+w+'+</td><td>'+(feet?['1.64','3.28','6.56'][i]:s)+'+</td>'));
    }
  }
});

test('Only short offshore fetch can soften light wind in the Conditions strip',()=>{
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const block=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
  const {cndOffshoreFetch:fetchM,cndChop:chop,cndRating:rate,cndRatingPlot:plot}=new Function(
    block('const plotExpand=', '// Keep the live chart')+block('const CNDLV=', '/* a field for an hour:')+block('function cndOffshoreFetch(', '/* the site: the field')+
    block('const cndSwMax=', 'const fSw2=')+block('const cndSheltered=', 'function cndForecast(')+
    ';return {cndOffshoreFetch,cndChop,cndRating,cndRatingPlot}')();
  const view={land:x=>x>.5,s:1,px:0,py:0};
  assert.equal(fetchM(view,90),600);
  for(const from of [0,270,null])assert.equal(fetchM(view,from),null);
  assert.equal(fetchM({...view,land:x=>Math.abs(x)>.5},90),null);
  assert.equal(chop(8,null),null);
  assert.ok(Math.abs(chop(8,1200)/chop(8,600)-Math.SQRT2)<1e-9);
  const f={ws:8,wg:12,sh:.2,hasSwell:true,chop:chop(8,600)};
  assert.equal(rate(f),0);
  for(const patch of [{chop:null},{wg:18},{wg:null},{hasSwell:false},{sh:.499}]){
    assert.equal(rate({...f,...patch}),1);
  }
  assert.equal(rate({...f,ws:11.5}),2);
  assert.equal(rate({...f,ws:17.5}),3);
  assert.equal(rate({...f,sh2:1.2}),2);
  assert.equal(rate(null),-1);
  const svg=plot([f,f,{...f,chop:null},null],x=>100*x,1);
  const stops=markup=>[...markup.matchAll(/<stop offset="([^"]+)" data-rating="(-?\d+)"/g)].map(m=>[+m[1],+m[2]]);
  const band=stops(svg);
  assert.deepEqual(band.map(s=>s[1]),[0,0,1,1,-1,-1]);
  assert.ok(band[1][0]<.5 && band[2][0]>.5);
  assert.equal(band[3][0],band[4][0]); // no data starts at a hard edge
  const peak=stops(plot([f,f,{...f,ws:20},f,f],x=>85*x,2));
  assert.deepEqual(peak.filter(s=>s[1]===3),[[.475,3],[.525,3]]);
});

test('Daily weather reflects daylight while retaining heavy rain and storm warnings',()=>{
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const daily=new Function(src.slice(src.indexOf('const skyOf='),src.indexOf('const skyWord='))+';return cndDaySky')();
  const sky=(code,hours,night=0)=>daily({days:[null,{code}],wx:{
    day:Array.from({length:48},(_,i)=>+(i>=30&&i<30+hours.length)),
    code:[...Array(30).fill(night),...hours]}},1);
  assert.equal(sky(51,[0,0,0,51,0,0,0,0,0,51,0,0]),'clear');
  assert.equal(sky(61,[2,2,1],61),'part');
  assert.equal(sky(53,[51,53,0]),'drizzle');
  assert.equal(sky(61,[61,0,61]),'rain');
  assert.equal(sky(65,[0,0,0]),'rain');
  assert.equal(sky(80,[0,0,0],65),'rain');
  assert.equal(sky(95,[0,0,0]),'storm');
  assert.equal(sky(51,[]),'drizzle');
});

test('ascent flags use elapsed time across consecutive intervals and preserve the qualifying peak',()=>{
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const code=html.slice(html.indexOf('const ascentRules='),html.indexOf('const rateText='));
  const warnings=new Function(code+';return ascentWarnings')();
  const check=(t,rates)=>{
    const vs=[null,...rates.map(v=>v==null?null:-v*.3048)],depth=[20];
    for(let i=1;i<t.length;i++)depth.push(depth.at(-1)+vs[i]*(t[i]-t[i-1])/60);
    return warnings(t,vs,depth)
  };
  assert.equal(check([0,2,4],[38,38]).level,0);
  assert.equal(check([0,2,4,6],[38,38,38]).level,1);
  assert.equal(check([0,2,4],[65,65]).level,2);
  assert.equal(check([0,10],[36.6]).level,1);
  assert.equal(check([0,10],[65]).level,2);
  assert.equal(check([0,10],[33]).level,0);
  assert.equal(check([0,4],[60]).level,0);
  assert.equal(check([0,3,6],[39,39]).level,1);
  assert.equal(check([0,1.25,4.99],[39,39]).level,0);
  assert.equal(check([0,1.25,5],[39,39]).level,1);
  for(const v of [null,0,33,-40])assert.equal(check([0,3,4,7],[44,v,44]).level,0);
  assert.equal(check([0,3,3,6],[44,44,44]).level,0);
  const mixed=check([0,1,3,5,6,9,12,13],[99,0,38,63,64,41,0]);
  assert.deepEqual(mixed.runs,[{start:2,end:3,level:1},{start:3,end:5,level:2},{start:5,end:6,level:1}]);
  assert.equal(mixed.peak,64*.3048);
  assert.equal(mixed.tone,'bad');
});

test('local slopes reject a depth outlier while preserving real motion at varying cadences',()=>{
  const html=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const code=html.slice(html.indexOf('const ascentRules='),html.indexOf('const rateText='));
  const {filteredRates,ascentWarnings}=new Function(code+';return {filteredRates,ascentWarnings}')();
  const rates=(t,z)=>filteredRates(t,z,t.map((x,i)=>i&&x>t[i-1]?(z[i]-z[i-1])*60/(x-t[i-1]):null));
  for(const dt of [.05,.25,.5,1,1.5,2,2.5,3,4,5]){
    const t=Array.from({length:Math.max(9,Math.ceil(15/dt)+1)},(_,i)=>i*dt);
    for(const speed of [-12,0,14]){
      const z=t.map((x,i)=>30+x*speed/60+(i===Math.floor(t.length/2)?.61:0));
      const v=rates(t,z);
      assert.ok(v.slice(1).every(x=>Math.abs(x-speed)<1e-7),String(dt));
      assert.equal(ascentWarnings(t,v,z).level,speed<0?1:0)
    }
  }
  const t=[0,.4,1.3,2.9,3.1,4.5,5,7,9,10,11];
  const z=t.map(x=>20-x*.4);
  assert.equal(ascentWarnings(t,rates(t,z),z).level,2);
  assert.deepEqual(rates([0,6,13,23],[12,9,16,12]),[null,-30,60,-24]);
  assert.deepEqual(rates([0,2,4,4,6,16],[20,21,20,22,21,20]),[null,30,-30,null,-30,-6]);
  assert.equal(ascentWarnings([0,2,4,6],[null,-12,-12,-12],[20,19.8,19.7,19.5]).level,0);
  assert.deepEqual(rates([0,2,4,6],[20,19,17,14]),[null,-60,-60,-60]);
});

test('critter comparisons have matching artwork, scale geometry, and sources',()=>{
  const sizes=require('../life/scale/index.json');
  const ids=new Set(require('../life/species.json').species.map(x=>String(x.id)));
  const dir=__dirname+'/../life/scale/';
  assert.deepEqual(fs.readdirSync(dir).filter(f=>f.endsWith('.webp')).sort(),
    Object.keys(sizes).map(id=>id+'.webp').sort());
  const artwork=new Map();
  for(const [id,{cm:[low,high],kg,label,span,cy,height,url,source,axis,measurePx}] of Object.entries(sizes)){
    assert.ok(ids.has(id)&&high>0&&(low===null||low>0&&low<high),id);
    assert.ok(label&&source&&new URL(url).protocol==='https:');
    assert.ok(span>0&&height>0&&cy>=height/2&&cy+height/2<=1024);
    if(axis)assert.ok(['width','height'].includes(axis),id);
    if(measurePx)assert.ok(measurePx>0&&measurePx<=(axis==='height'?height:span),id);
    if(kg)assert.ok(kg.length===2&&kg.every(Number.isFinite)&&kg[0]>0&&kg[1]>kg[0],id);
    const file=fs.readFileSync(dir+id+'.webp');
    const digest=require('node:crypto').createHash('sha256').update(file).digest('hex');
    assert.ok(!artwork.has(digest),id+' repeats artwork for '+artwork.get(digest));
    artwork.set(digest,id);
    assert.equal(file.toString('ascii',8,12),'WEBP');
    assert.equal(file.readUInt32LE(4)+8,file.length);
  }
});

test('critter lengths preserve small polyp sizes and whole feet',()=>{
  const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
  const format=new Function('imp',src.slice(src.indexOf('function lifeLength('),src.indexOf('function lifeScale('))+';return lifeLength');
  const metric=format(()=>false),imperial=format(()=>true);
  assert.deepEqual([0.7,1,30,180].map(metric),['7 mm','1 cm','30 cm','1.8 m']);
  assert.deepEqual([0.7,1,15.24,182.88,190.5].map(imperial),['0.3″','0.4″','6″','6′','6′ 3″']);
});
