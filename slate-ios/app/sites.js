/* Shared catalog rules. Coordinates are published references, not surveyed navigation fixes. */
(function(root){
'use strict';
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/['’‘`´ʻʼ]/g,'').replace(/\bm\/v\b/g,'mv').replace(/[^a-z0-9]+/g,' ').trim();   // an apostrophe is no gap: Bari's is baris
const point=s=>s&&Number.isFinite(s.lat)&&Math.abs(s.lat)<=90&&Number.isFinite(s.lon)&&Math.abs(s.lon)<=180;
const url=s=>{try{const u=new URL(s);return /^https?:$/.test(u.protocol)?u.href:''}catch{return ''}};
function search(c,q='',region=''){
 const words=norm(q).split(' ').filter(Boolean);
 return (c.sites||[]).filter(s=>point(s)&&s.reviewStatus==='published_unverified'&&(!region||s.region===region)&&words.every(w=>norm([s.name,s.num||'',...(s.aliases||[]),s.region,c.groups?.[s.region]||''].join(' ')).includes(w))).sort((a,b)=>a.name.localeCompare(b.name));
}
function suggest(c,d){
 const name=norm(d.site),place=norm(d.place);
 const score=s=>{
  const names=[s.name,...(s.aliases||[])].map(norm),tokens=name.split(' ').filter(Boolean);
  const exact=names.includes(name),overlap=Math.max(...names.map(n=>tokens.filter(t=>n.split(' ').includes(t)).length));
  const destination=norm(c.regions?.[s.region]||s.region);
  return (exact?100:overlap*10)+(place&&place.includes(destination)?5:0);
 };
 return search(c).map(s=>({s,score:score(s)})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||a.s.name.localeCompare(b.s.name)).map(x=>x.s);
}
/* Matching a logged dive to a site. A name alone is never enough, because the same name turns up in different seas: the dive has to
   belong to the site's destination as well, by what is written on it, by its recorded position, or (hint) by the trip it was on.
   sure is the one site whose name is the dive's own; maybe are sites whose names are close to it. */
/* Which part of a reef a name is: the wall, the shallows, and the deep end of one reef are different dives. */
const PART={wall:'wall',pared:'wall',shallow:'shallow',bajo:'shallow',deep:'deep',profundo:'deep'};
const parts=ts=>new Set(ts.map(t=>PART[t]).filter(Boolean));
const sameParts=(a,b)=>a.size===b.size&&[...a].every(x=>b.has(x));
const STOP=new Set(['the','and','of','a','at','playa','beach','bay','baai','reef','wreck','dive','site','point']);
const names=s=>{const out=new Set();for(const n of [s.name,...(s.aliases||[])])for(const part of [n,...String(n).split('/'),String(n).replace(/\([^)]*\)/g,' ')]){const k=norm(part);if(k)out.add(k)}return [...out]};
/* Names are compared by what they say, not how they are written: "The Cliff" is Cliff, and "Baris Reef", "Bari Reef" and
   "Bari's Reef" are one name. */
const stem=t=>t.length>3&&t.endsWith('s')?t.slice(0,-1):t;
const key=n=>n.split(' ').filter(t=>t&&t!=='the').map(stem).join(' ');
const km=(a,b)=>{const K=Math.PI/180,x=(b.lon-a.lon)*K*Math.cos((a.lat+b.lat)/2*K),y=(b.lat-a.lat)*K;return Math.hypot(x,y)*6371};
const edit1=(a,b)=>{if(a===b)return true;if(Math.min(a.length,b.length)<4||Math.abs(a.length-b.length)>1)return false;
 let i=0,j=0,e=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;continue}if(++e>1)return false;if(a.length>b.length)i++;else if(b.length>a.length)j++;else{i++;j++}}return e+(a.length-i)+(b.length-j)<=1};
function regionsOf(c,d){
 const text=' '+norm([d.site,d.place,d.loc].join(' '))+' ',out=new Set();
 for(const [k,v] of Object.entries(c.regions||{}))if(text.includes(' '+norm(v)+' '))out.add(k);
 if(point(d))for(const s of c.sites||[])if(point(s)&&km(d,s)<25)out.add(s.region);
 return [...out];
}
function match(c,d,hint=[]){
 const mine=regionsOf(c,d),regs=new Set(mine.length?mine:hint),none={sure:null,maybe:[]};
 if(!norm(d.site))return none;
 if(!mine.length){
  // A grouped country may contain several reefs with the same site name.
  const n=norm(d.site),k=key(n),place=' '+norm([d.place,d.loc].join(' '))+' ';
  const regions=Object.keys(c.groups||{}).filter(r=>c.groups[r]===c.countries?.[r]&&place.includes(' '+norm(c.groups[r])+' '));
  if(regions.length){
   const hit=search(c).filter(s=>regions.includes(s.region)&&names(s).some(a=>a===n||k&&key(a)===k));
   return hit.length===1?{sure:hit[0],maybe:[]}:{sure:null,maybe:hit};
  }
 }
 if(!regs.size){
  // Without destination context, only offer a unique name for review.
  const n=norm(d.site),hit=search(c).filter(s=>names(s).includes(n));
  return hit.length===1?{sure:null,maybe:hit}:none;
 }
 const pool=search(c).filter(s=>regs.has(s.region));
 // Keep the destination when it is part of a published name, as in Silk Cayes Wall.
 let name=norm(d.site);
 if(!pool.some(s=>names(s).includes(name)))for(const r of regs){const w=norm(c.regions[r]);if(w&&name!==w)name=(' '+name+' ').replace(' '+w+' ',' ').trim()}
 const tok=n=>n.split(' ').filter(t=>t&&!STOP.has(t)).map(stem),mt=tok(name),kn=key(name),mp=parts(mt);
 const exact=pool.filter(s=>names(s).some(n=>n===name||kn&&key(n)===kn));
 /* the same site listed twice, from two sources, is still one site */
 if(exact.length&&exact.every(s=>km(s,exact[0])<1.5))return{sure:exact.find(s=>norm(s.name)===name)||exact.find(s=>(s.links||[]).length)||exact[0],maybe:[]};
 if(!mt.length)return none;
 const close=s=>names(s).some(n=>{const st=tok(n);if(!st.length)return false;const sp=parts(st);if(mp.size&&sp.size&&![...mp].some(x=>sp.has(x)))return false;   // the wall is not the shallows
  const [few,many]=st.length<=mt.length?[st,mt]:[mt,st];return few.every(t=>many.some(u=>few.length>1||Math.min(t.length,u.length)>=5?edit1(t,u):t===u))});
 if(exact.length)return{sure:null,maybe:exact};
 /* A name that is most of one site's, and of no other's, is that site: "Oil Slick" for Oil Slick Leap, "Karpata Reef" for Karpata. */
 const near=pool.filter(close),whole=s=>names(s).some(n=>{const st=tok(n);if(!sameParts(mp,parts(st)))return false;return mt.length>=2&&mt.every(t=>st.includes(t))||st.length>=2&&st.every(t=>mt.includes(t))||mt.length===1&&st.length===1&&mt[0]===st[0]}),one=near.filter(whole);
 if(one.length&&one.every(s=>km(s,one[0])<1.5))return{sure:one.find(s=>(s.links||[]).length)||one[0],maybe:[]};
 return{sure:null,maybe:near.slice(0,3)};
}
function cleanMatch(s){
 if(!point(s)||typeof s.id!=='string'||!s.id||typeof s.name!=='string')return null;
 const o={lat:s.lat,lon:s.lon};
 for(const k of ['id','name','region','regionName','source','version','confirmedAt','role','quality'])o[k]=String(s[k]||'').slice(0,300);
 o.sourceUrl=url(s.sourceUrl);return o;
}
function link(d,s,version,regionName=''){
 const siteMatch=cleanMatch({...s,regionName,version,confirmedAt:new Date().toISOString()});
 if(!siteMatch||s.reviewStatus!=='published_unverified')throw new Error('Site is not available');
 return {...d,siteMatch};
}
function unlink(d){const o={...d};delete o.siteMatch;return o}
const api={norm,url,search,suggest,names,regionsOf,match,cleanMatch,link,unlink};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.SlateSites=api;
})(globalThis);
