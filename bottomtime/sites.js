/* Shared catalog rules. Coordinates are published references, not surveyed navigation fixes. */
(function(root){
'use strict';
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const point=s=>s&&Number.isFinite(s.lat)&&Math.abs(s.lat)<=90&&Number.isFinite(s.lon)&&Math.abs(s.lon)<=180;
const url=s=>{try{const u=new URL(s);return /^https?:$/.test(u.protocol)?u.href:''}catch{return ''}};
function search(c,q='',region=''){
 const words=norm(q).split(' ').filter(Boolean);
 return (c.sites||[]).filter(s=>point(s)&&s.reviewStatus==='published_unverified'&&(!region||s.region===region)&&words.every(w=>norm([s.name,...(s.aliases||[]),s.region].join(' ')).includes(w))).sort((a,b)=>a.name.localeCompare(b.name));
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
function cleanMatch(s){
 if(!point(s)||typeof s.id!=='string'||!s.id||typeof s.name!=='string')return null;
 const o={lat:s.lat,lon:s.lon};
 for(const k of ['id','name','region','source','version','confirmedAt','role','quality'])o[k]=String(s[k]||'').slice(0,300);
 o.sourceUrl=url(s.sourceUrl);return o;
}
function link(d,s,version){
 const siteMatch=cleanMatch({...s,version,confirmedAt:new Date().toISOString()});
 if(!siteMatch||s.reviewStatus!=='published_unverified')throw new Error('Site is not available');
 return {...d,siteMatch};
}
function unlink(d){const o={...d};delete o.siteMatch;return o}
const api={norm,url,search,suggest,cleanMatch,link,unlink};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.SlateSites=api;
})(globalThis);
