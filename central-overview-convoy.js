'use strict';
const fs=require('node:fs');
const path=require('node:path');
function convoyField(state,now=Date.now()){
 const key=new Date(now).toISOString().slice(0,7);
 const unavailable={name:'Convoys This Month (UTC)',value:'Verified monthly aggregate unavailable — not zero.',inline:false};
 if(state?.version!==1||!Array.isArray(state.applied))return unavailable;
 const rows=state.applied.filter(x=>x?.key===key);
 if(rows.length!==1)return unavailable;
 const r=rows[0],at=Date.parse(r.observedAt),count=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000;
 if(r.closed!==false||!Number.isFinite(at)||at>now||now-at>36*3600000||new Date(at).toISOString().slice(0,7)!==key||
 ![r.total,r.kings,r.external,r.other].every(count)||r.total!==r.kings+r.external+r.other)return unavailable;
 const s=r.categorySplit;
 if(s!==undefined&&(!s||![s.partner,s.external].every(count)||s.partner+s.external!==r.external))return unavailable;
 return {name:'Convoys This Month (UTC)',value:'**'+r.total+'** elapsed registered convoys (not verified attendance)\nKings: **'+r.kings+'** · '+(s?'Partner: **'+s.partner+'** · External: **'+s.external+'**':'Partner / External combined: **'+r.external+'**')+' · Unclassified: **'+r.other+'**\nConfirmed aggregate: <t:'+Math.floor(at/1000)+':R>',inline:false};
}
function loadConvoyField(now=Date.now()){
 let state=null;
 try{state=JSON.parse(fs.readFileSync(path.join(__dirname,'data','convoy-statistics-monthly-state.json'),'utf8'));}catch{}
 return convoyField(state,now);
}
module.exports={convoyField,loadConvoyField};
