'use strict';
// Existing public Convoy Statistics only. Explicit in-place publisher; no POST/DELETE or inferred baseline.
const fs=require('node:fs');
const {decryptEventState}=require('./event-leadership-state');
const {isDeepStrictEqual:same}=require('node:util');
const {validateInventory,participationFromHistory,monthPeriod,currentMonthParticipation}=require('./event-durable-history');
const API='https://discord.com/api/v10',GUILD='1114967437788577792';
const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
const ID=/^[1-9]\d{16,21}$/;
const LIVE_FIELD='Latest Verified UTC Source Snapshot';
const ANNUAL_FIELD='Owner-confirmed Annual Total';
const PLATFORM_FOOTER='External includes Partner convoys. Platform counts show recorded assignments only.';
function fail(stage=''){throw Error('Convoy Statistics source or reconciliation unverified'+(stage?' '+stage:''));}
const plain=x=>String(x??'').replace(/\*\*|__|\x60/g,'').trim();
const normal=x=>plain(x).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,'');
const validCount=x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000;
function tuple(t,k,e,o=0){
 const a={total:Number(t),kings:Number(k),external:Number(e)};
 const other=Number(o);
 if(![...Object.values(a),other].every(validCount)||a.total!==a.kings+a.external+other)fail();
 if(other)a.other=other;
 return a;
}
function sum(rows){return rows.reduce((a,b)=>tuple(a.total+b.total,a.kings+b.kings,a.external+b.external,(a.other||0)+(b.other||0)),tuple(0,0,0));}
function equal(a,b){return a.total===b.total&&a.kings===b.kings&&a.external===b.external&&(a.other||0)===(b.other||0);}
function optionalCount(rows,re){
 const found=rows.map(l=>l.match(re)).filter(Boolean);
 if(found.length>1)fail();
 return found.length?found[0][1]:0;
}
function lines(embed){
 return [embed.description,...(embed.fields||[]).flatMap(f=>[f.name,f.value])]
   .flatMap(x=>plain(x).split(/\r?\n/)).map(plain).filter(Boolean);
}
function single(rows,re){
 const found=rows.map(l=>l.match(re)).filter(Boolean);
 if(found.length!==1)fail();return found[0][1];
}
function put(map,key,row){if(Object.hasOwn(map,key))fail();map[key]=row;}
function parsePanel(message){
 if(!Array.isArray(message?.embeds)||message.embeds.length<3||message.embeds.length>10)fail();
 const main=message.embeds.filter(e=>normal(e.title)==='kingslogisticsconvoystatistics');
 const records=message.embeds.filter(e=>normal(e.title)==='platformsrecords');
 if(main.length!==1||records.length!==1)fail();
 const l=lines(main[0]),total=tuple(single(l,/^(?:Total Convoys Attended|Recorded Convoy Total):\s*(\d+)$/i),
   single(l,/^(?:Kings Convoys|Recorded Kings Convoys):\s*(\d+)$/i),single(l,/^(?:External Convoys Attended|Recorded Non-Kings Convoys):\s*(\d+)$/i),optionalCount(l,/^(?:Other Convoys Attended|Recorded Unclassified Convoys):\s*(\d+)$/i));
 const years={},months={};
 for(const line of l){
  const m=line.match(/^(\d{4})\s*[—–-]\s*(\d+)\s+total\s*·\s*(\d+)\s+Kings\s*·\s*(\d+)\s+external(?:\s*·\s*(\d+)\s+other)?$/i);
  if(m)put(years,m[1],tuple(...m.slice(2)));
 }
 if(!Object.keys(years).length||!equal(total,sum(Object.values(years))))fail();
 for(const e of message.embeds){
  const m=plain(e.title).match(/^Convoy Statistics\s*[—–-]\s*(\d{4})$/i);
  if(!m)continue;
  const year=m[1],ls=lines(e);
  if(!years[year]||Object.hasOwn(months,year))fail();
  const t=tuple(single(ls,/^(?:Total|Recorded Total):\s*(\d+)$/i),single(ls,/^Kings:\s*(\d+)$/i),single(ls,/^External:\s*(\d+)$/i),optionalCount(ls,/^Other:\s*(\d+)$/i));
  if(!equal(t,years[year]))fail();
  const data={};
  for(const line of ls){
   const q=line.match(/^([A-Za-z]+)\s*[—–-]\s*(\d+)\s+total\s*·\s*(\d+)\s+Kings\s*·\s*(\d+)\s+external(?:\s*·\s*(\d+)\s+other)?$/i);
   if(!q)continue;
   const index=MONTHS.findIndex(x=>x.toLowerCase()===q[1].toLowerCase());
   if(index<0)fail();
   put(data,year+'-'+String(index+1).padStart(2,'0'),tuple(...q.slice(2)));
  }
  if(!Object.keys(data).length||!equal(t,sum(Object.values(data))))fail();
  months[year]=data;
 }
 if(!Object.keys(months).length||message.embeds.length!==2+Object.keys(months).length)fail();
 const platforms={};
 for(const line of lines(records[0])){
  const p=line.match(/^([A-Za-z][A-Za-z0-9 _-]{0,40})\s*[—–-]\s*(\d+)$/);
  if(p){const v=Number(p[2]);if(!validCount(v))fail();put(platforms,p[1].trim(),v);}
 }
 const platformSum=Object.values(platforms).reduce((a,b)=>a+b,0);
 if(!Object.keys(platforms).length||platformSum>total.total)fail();
 // Only the explicit presentation contract allows a hidden residual. Older
 // panels still require exact sums. Never relabel that residual as TruckersMP.
 if(platformSum<total.total){
  if(records[0].footer?.text!==PLATFORM_FOOTER||Object.hasOwn(platforms,'Unverified'))fail();
  platforms.Unverified=total.total-platformSum;
 }
 return {total,years,months,platforms};
}
function reconciliation(panel,state,monthlyReport,now=Date.now()){
 const ledger=validateInventory(state.durableEventHistory);
 if(!Number.isFinite(now)||Date.parse(ledger.observedAt)>now+60000||now-Date.parse(ledger.observedAt)>36*3600000)fail('HISTORICAL_LEDGER_STALE');
 const rows=state.eventMonthClosures||[];
 const shown=Object.assign({},...Object.values(panel.months));
 const knownReports=new Map((monthlyReport.publishedMonths||[]).filter(r=>validCount(r.convoysParticipated)).map(r=>[r.key,r.convoysParticipated]));
 const latest=Object.keys(shown).sort().at(-1);
 const result={overlapping:0,overlapConflicts:0,newClosedCandidates:0,unclassifiedCandidates:0,reportConflicts:0,openMonthObserved:null};
 for(const row of rows){
  const c=row.claims;
  if(!c||!validCount(c.participated)||!c.types||!validCount(c.types.kings)||!validCount(c.types.unclassified))fail();
  if(knownReports.has(row.key)&&knownReports.get(row.key)!==c.participated)result.reportConflicts++;
  if(shown[row.key]){
   result.overlapping++;
   if(shown[row.key].total!==c.participated||shown[row.key].kings!==c.types.kings)result.overlapConflicts++;
  }else if(row.key>latest&&row.key<new Date(now).toISOString().slice(0,7)){
   result.newClosedCandidates++;
   if(c.types.unclassified>0)result.unclassifiedCandidates++;
  }
 }
 for(const [key,value] of knownReports)if(shown[key]&&shown[key].total!==value)result.overlapConflicts++;
 const current=new Date(now).toISOString().slice(0,7);
 result.openMonthObserved=participationFromHistory(ledger,monthPeriod(current),now).count;
 return result;
}
// Owner-confirmed aggregate is authoritative for the stated month, not an
// increment on top of a possibly already published month. A platform split
// is deliberately not inferred from game labels (ETS2 / ATS).
function confirmedMonthPreview(panel,document,now=Date.now()){
 if(document?.version!==1||!Array.isArray(document.months)||document.months.length>1200)fail();
 const months=Object.assign({},...Object.values(panel.months));
 const years=Object.fromEntries(Object.entries(panel.years).map(([k,v])=>[k,{...v}]));
 const seen=new Set(),pending=[];let total={...panel.total};
 for(const row of document.months){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.key)||row.key>=new Date(now).toISOString().slice(0,7)||
    seen.has(row.key)||row.authority!=='ceo-confirmed-participation'||
    ![row.total,row.kings,row.external].every(validCount)||row.platformBreakdown!==null)fail();
  seen.add(row.key);
  const next=tuple(row.total,row.kings,row.external),year=row.key.slice(0,4);
  const prior=months[row.key]||tuple(0,0,0);
  let confirmedAdditiveCorrection=false;
  if(row.previousConfirmedBaseline!==undefined){
   const b=row.previousConfirmedBaseline;
   if(!b||![b.total,b.kings,b.external].every(validCount)||b.total!==b.kings+b.external||
      next.kings!==b.kings||next.external<=b.external||(!equal(prior,b)&&!equal(prior,next)))fail();
   confirmedAdditiveCorrection=true;
  }
  // Missing detailed year data may conceal an already counted month.
  if(years[year]&&!panel.months[year])fail();
  const oldYear=years[year]||tuple(0,0,0);
  if(!months[row.key]&&Object.keys(months).some(k=>k.slice(0,4)===year&&k>row.key))fail();
  years[year]=tuple(oldYear.total-prior.total+next.total,oldYear.kings-prior.kings+next.kings,oldYear.external-prior.external+next.external,(oldYear.other||0)-(prior.other||0));
  total=tuple(total.total-prior.total+next.total,total.kings-prior.kings+next.kings,total.external-prior.external+next.external,(total.other||0)-(prior.other||0));
  months[row.key]=next;
  pending.push({key:row.key,previous:prior.total,confirmed:next.total,delta:next.total-prior.total,platformReconciliationRequired:!equal(prior,next),confirmedAdditiveCorrection});
 }
 if(!equal(total,sum(Object.values(years))))fail();
 return {total,years,months,changes:pending,publicationAuthorized:false};
}
async function discover(get){
 const request=async(route,stage)=>{try{return await get(route);}catch{fail(stage);}};
 const bot=await request('/users/@me','BOT_IDENTITY'),channels=await request('/guilds/'+GUILD+'/channels','CHANNEL_INVENTORY');
 if(!ID.test(bot?.id)||!Array.isArray(channels))fail('BOT_OR_CHANNEL_INVENTORY');
 const matches=channels.filter(c=>[0,5].includes(c?.type)&&normal(c.name).endsWith('convoystatistics'));
 if(matches.length!==1||!ID.test(matches[0].id)||(matches[0].guild_id&&matches[0].guild_id!==GUILD))fail('CHANNEL_MATCH');
 const channel=matches[0].id;
 const direct=await request('/channels/'+channel,'CHANNEL_IDENTITY');
 if(direct?.id!==channel||direct.guild_id!==GUILD||direct.type!==matches[0].type||
    normal(direct.name)!==normal(matches[0].name))fail('CHANNEL_IDENTITY');
 const seen=new Set(),candidates=[];let before=null,complete=false;
 for(let page=0;page<10;page++){
  const messages=await request('/channels/'+channel+'/messages?limit=100'+(before?'&before='+before:''),'HISTORY_READ');
  if(!Array.isArray(messages)||messages.length>100)fail('HISTORY_SHAPE');
  for(const m of messages){
   if(!ID.test(m?.id)||m.channel_id!==channel||seen.has(m.id)||(before&&BigInt(m.id)>=BigInt(before)))fail('HISTORY_CURSOR');
   seen.add(m.id);
   if(m.embeds?.some(e=>normal(e.title)==='kingslogisticsconvoystatistics'))candidates.push(m);
  }
  if(messages.length<100){complete=true;break;}
  before=messages.map(m=>m.id).reduce((a,b)=>BigInt(a)<BigInt(b)?a:b);
 }
 if(!complete||candidates.length!==1)fail('PANEL_CANDIDATE');
 const candidate=candidates[0];
 const message=await request('/channels/'+channel+'/messages/'+candidate.id,'PANEL_READ');
 if(message?.id!==candidate.id||message.channel_id!==channel||message.author?.id!==candidate.author?.id)fail('PANEL_IDENTITY');
 let panel;try{panel=parsePanel(message);}catch{fail('PANEL_FORMAT');}
 return {panel,ownerMatches:message.author?.id===bot.id&&!message.webhook_id,message,channel,botId:bot.id};
}
function renderEmbeds(panel,preview,report,now=Date.now()){
 const grouped={...panel.months};
 for(const [key,val] of Object.entries(preview.months)){
  const y=key.slice(0,4);grouped[y]={...grouped[y],[key]:val};
 }
 const platforms={...panel.platforms};
 for(const c of preview.changes){
  // Without a source-backed platform split, only a wholly new month can
  // safely be added to the unverified bucket; never guess a replacement.
  if(c.platformReconciliationRequired){
   if((c.previous!==0&&!c.confirmedAdditiveCorrection)||c.delta<0)fail();
   platforms.Unverified=(platforms.Unverified||0)+c.delta;
  }
 }
 if(Object.values(platforms).reduce((a,b)=>a+b,0)!==preview.total.total)fail();
 const fmt=(label,r)=>'**'+label+'** — '+r.total+' total · '+r.kings+' Kings · '+r.external+' external'+(r.other?' · '+r.other+' other':'');
 const totals=r=>'**Total:** '+r.total+'\n**Kings:** '+r.kings+'\n**External:** '+r.external+(r.other?'\n**Other:** '+r.other:'');
 const color=0x182DFF;
 const conflicts=[];
 for(const row of report.publishedMonths||[]){
  if(preview.months[row.key]&&validCount(row.convoysParticipated)&&preview.months[row.key].total!==row.convoysParticipated){
   conflicts.push(row.key+': panel '+preview.months[row.key].total+' / later report '+row.convoysParticipated);
  }
 }
 const status=conflicts.length?'Owner-confirmed statistics; earlier report differs: '+conflicts.join('; ')+'. Historical report reconciliation pending.':'Confirmed month totals; historic source coverage not independently certified.';
 const reg=preview.registrations||{};
 const regKeys=Object.keys(reg).sort();
 function registrationRollup(keys){
  const fields=['total','kings','partner','external','unclassified','completed','cancelled','confirmedSlots'];
  const result=Object.fromEntries(fields.map(k=>[k,0]));
  for(const key of keys){
   const r=reg[key];
   if(!r||!fields.every(k=>validCount(r[k]))||r.total!==r.kings+r.partner+r.external+r.unclassified||
      r.completed+r.cancelled>r.total||r.confirmedSlots+r.cancelled>r.total)fail();
   for(const k of fields)result[k]+=r[k];
  }
  return result;
 }
 const regTotal=registrationRollup(regKeys);
 const regText=r=>r.total+' registered · '+r.kings+' Kings / '+r.partner+' Partner / '+r.external+' External / '+r.unclassified+' unclassified\n'+r.completed+' Completed status · '+r.cancelled+' cancelled · '+r.confirmedSlots+' non-cancelled with confirmed slot';
 const note=(preview.liveNote?' '+preview.liveNote:'')+(preview.total.other?' Other = registered convoys awaiting category classification.':'');
 const main={title:'Kings Logistics — Convoy Statistics',color,
  description:'Historical reported totals and elapsed registration claims; not independently verified attendance. The non-Kings column includes Partner and External.\n\n**Recorded Convoy Total:** '+preview.total.total+'\n**Recorded Kings Convoys:** '+preview.total.kings+'\n**Recorded Non-Kings Convoys:** '+preview.total.external+(preview.total.other?'\n**Recorded Unclassified Convoys:** '+preview.total.other:''),
  fields:[{name:'By Year',value:Object.keys(preview.years).sort().map(y=>fmt(y,preview.years[y])).join('\n'),inline:false}],
  footer:{text:'Kings Logistics • '+status+note},timestamp:new Date(now).toISOString()};
 if(regKeys.length){
  const missing=preview.registrationMonths-regKeys.length;
  main.fields.push({name:'Registered Convoys — Observed UTC Months',value:'Historical reported total before '+preview.sourceStart+': '+preview.baselineTotal+' (registration coverage unknown).\n'+regText(regTotal)+'\nMonths with evidence: '+regKeys.length+(missing?' · '+missing+' newer months lack registration detail':'')+'. Dated observed records only, including future and cancelled records; unknown dates are not allocated. Actual Kings attendance: not verified. Do not add these registrations to the recorded total.',inline:false});
 }
 const years=Object.keys(grouped).sort().map(y=>({title:'Convoy Statistics — '+y,color,description:totals(preview.years[y]),fields:[{name:'Monthly Statistics',value:Object.entries(grouped[y]).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>fmt(MONTHS[Number(k.slice(5))-1],v)).join('\n'),inline:false}]}));
 for(const e of years){
  const y=e.title.slice(-4),entries=Object.entries(grouped[y]);
  const known=entries.filter(([k])=>Object.hasOwn(preview.categorySplits||{},k));
  if(!known.length)continue;
  let partner=0,external=0;
  const detail=known.sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>{
   const s=preview.categorySplits[k];
   if(!validCount(s.partner)||!validCount(s.external)||s.partner+s.external!==v.external)fail();
   partner+=s.partner;external+=s.external;
   return MONTHS[Number(k.slice(5))-1]+': Partner '+s.partner+' · External '+s.external;
  });
  const combined=preview.years[y].external-partner-external;
  if(combined<0)fail();
  e.fields.push({name:'Verified category breakdown',value:'Partner '+partner+' · External '+external+' · Combined legacy '+combined+'\n'+detail.join('\n'),inline:false});
 }
 for(const e of years){
  const year=e.title.slice(-4),keys=regKeys.filter(k=>k.startsWith(year+'-'));
  if(!keys.length)continue;
  const r=registrationRollup(keys);
  const detail=keys.map(k=>{
   const x=reg[k];return MONTHS[Number(k.slice(5))-1].slice(0,3)+': '+x.total+' | '+[x.kings,x.partner,x.external,x.unclassified].join('/')+' | '+x.completed+' | '+x.cancelled+' | '+x.confirmedSlots;
  });
  e.fields.push({name:'Registered Convoys — Observed Months Only',value:regText(r)+'\nMonth: registered | K/P/E/? | completed | cancelled | slot\n'+detail.join('\n'),inline:false});
 }
 const rank=arr=>arr.sort((a,b)=>b[1].total-a[1].total||a[0].localeCompare(b[0]))[0];
 const bestYear=rank(Object.entries(preview.years)),bestMonth=rank(Object.entries(preview.months));
 const visiblePlatforms=Object.entries(platforms).filter(([k])=>k!=='Unverified');
 if(!visiblePlatforms.length)fail();
 const records={title:'Platforms & Records',color,fields:[
  {name:'Platforms',value:visiblePlatforms.map(([k,v])=>'**'+k+'** — '+v).join('\n'),inline:true},
  {name:'Records',value:'🏆 Most Active Year: '+bestYear[0]+' — '+bestYear[1].total+' convoys\n📅 Most Active Recorded Month: '+bestMonth[0]+' — '+bestMonth[1].total+' convoys',inline:true}],
  footer:{text:PLATFORM_FOOTER}};
 const embeds=[main,...years,records];
 checkEmbedBudget(embeds);
 const verified=parsePanel({embeds});
 if(!equal(verified.total,preview.total))fail();
 return embeds;
}
// Only one clearly labelled field is live. It is not part of the durable
// monthly parser, lifetime sum, owner baseline or attendance evidence.
function checkEmbedBudget(embeds){
 const chars=e=>e.title.length+(e.description||'').length+(e.footer?.text||'').length+(e.fields||[]).reduce((n,f)=>n+f.name.length+f.value.length,0);
 if(embeds.length>10||embeds.reduce((n,e)=>n+chars(e),0)>6000||embeds.some(e=>e.title.length>256||(e.description||'').length>4096||(e.footer?.text||'').length>2048||e.fields.some(f=>f.value.length>1024||f.name.length>256)))fail();
}
// The CEO's annual aggregate is distinct from the categorized monthly ledger.
// Never infer the missing months, categories or platforms, or add the total
// again to the existing lifetime count. Both existing publishers use this
// same document; the live field and durable state keep their own contracts.
function attachConfirmedYears(embeds,document,now=Date.now()){
 const rows=document?.years;
 if(rows===undefined)return embeds;
 if(document.version!==1||!Array.isArray(rows)||rows.length>20)fail('OWNER_ANNUAL');
 const seen=new Set(),panel=parsePanel({embeds});
 const annual=rows.map(r=>{
  if(!r||Object.keys(r).sort().join(',')!=='authority,categoryBreakdown,confirmedOn,monthBreakdown,platformBreakdown,scope,total,year'||
     typeof r.year!=='string'||!/^\d{4}$/.test(r.year)||seen.has(r.year)||!validCount(r.total)||!panel.years[r.year]||
     r.authority!=='ceo-confirmed-annual-participation'||r.scope!=='owner-calculated-events-organised-and-attended'||
     r.monthBreakdown!==null||r.categoryBreakdown!==null||r.platformBreakdown!==null||
     typeof r.confirmedOn!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(r.confirmedOn)||r.confirmedOn.slice(0,4)<r.year)fail('OWNER_ANNUAL');
  const stamp=Date.parse(r.confirmedOn+'T00:00:00Z');
  if(!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,10)!==r.confirmedOn||stamp>now)fail('OWNER_ANNUAL');
  seen.add(r.year);
  const recorded=panel.years[r.year].total,delta=r.total-recorded;
  const note=delta>0?delta+' events not yet reconciled to monthly records':delta<0?(-delta)+' recorded events above confirmed total; reconciliation required':'monthly figures reconcile';
  return {year:r.year,text:'**'+r.year+': '+r.total+' events** — CEO-confirmed '+r.confirmedOn+'\nRecorded monthly breakdown: '+recorded+' · '+note+'.'};
 }).sort((a,b)=>a.year.localeCompare(b.year));
 const next=embeds.map(e=>{
  const fields=(e.fields||[]).filter(f=>f.name!==ANNUAL_FIELD);
  if(normal(e.title)==='kingslogisticsconvoystatistics'){
   const byYear=fields.map(f=>f.name==='By Year'?{...f,name:'Recorded Breakdown by Year'}:f);
   return {...e,fields:[...annual.map(x=>({name:ANNUAL_FIELD,value:x.text+'\nNot added again to recorded totals.',inline:false})),...byYear]};
  }
  const m=plain(e.title).match(/^Convoy Statistics\s*[—–-]\s*(\d{4})$/i);
  if(m&&seen.has(m[1]))return {...e,...(typeof e.description==='string'?{description:e.description.replace(/^(\*\*)?Total:/m,'$1Recorded Total:')}:{} ),
   fields:[{name:ANNUAL_FIELD,value:annual.find(x=>x.year===m[1]).text,inline:false},...fields]};
  if(normal(e.title)==='platformsrecords')return {...e,fields:fields.map(f=>f.name==='Records'?
   {...f,value:f.value.replace('Most Active Year:','Most Active Recorded Year:')}:f)};
  return e;
 });
 checkEmbedBudget(next);
 if(!same(parsePanel({embeds:next}),panel))fail('OWNER_ANNUAL');
 return next;
}
function sourceSnapshotField(live,now=Date.now()){
 const {trusted}=require('./event-live-planning');
 if(!trusted(live,now)||live.version<2||live.statistics.month!==new Date(now).toISOString().slice(0,7))fail('LIVE_GENERATION');
 const a=live.statistics;
 const stamp=Math.floor(Date.parse(live.sourceAt)/1000);
 return {name:LIVE_FIELD,inline:false,value:
  '**'+a.month+' (UTC)** · **'+a.total+'** registered claims\n'+
  'Kings **'+a.kings+'** · Partner **'+a.partner+'** · External **'+a.external+'** · Unclassified **'+a.unclassified+'**\n'+
  'Elapsed **'+a.elapsed+'** · Completed status **'+a.completed+'** · Cancelled **'+a.cancelled+'**\n'+
  'Confirmed slots **'+a.confirmedSlots+'** (non-cancelled) · Undated **'+a.undated+'** (all sources)\n'+
  (live.version>=4?require('./convoy-participation').participationPlanText(live.participationPlan)+'\n':'')+
  'Source <t:'+stamp+':R> · 5-minute target; fresh for 15 minutes.\n'+
  'Source claims only; not attendance or historical totals.'};
}
// Historic refresh must preserve the newer, independently stored source
// snapshot. Accept only the exact bot-generated aggregate grammar.
function retainedLiveField(embeds){
 const matches=embeds.flatMap(e=>(e.fields||[]).filter(f=>f.name===LIVE_FIELD).map(f=>({e,f})));
 if(matches.length===0)return null;
 if(matches.length!==1||normal(matches[0].e.title)!=='kingslogisticsconvoystatistics'||matches[0].f.inline===true)fail('LIVE_FIELD');
 const f=matches[0].f;
 const m=plain(f.value).match(/^(\d{4}-(?:0[1-9]|1[0-2])) \(UTC\) · (\d+) registered claims\nKings (\d+) · Partner (\d+) · External (\d+) · Unclassified (\d+)\nElapsed (\d+) · Completed status (\d+) · Cancelled (\d+)\nConfirmed slots (\d+) \(non-cancelled\) · Undated (\d+) \(all sources\)\n(?:Kings plan \(non-cancelled\): (\d+) · current (\d+) · next (\d+) · later (\d+) · undated (\d+) · no Event link (\d+) \(not attendance\)\.\n(?:Year plan \(remaining UTC months\): (\d{4}) (\d+) · (\d{4}) (\d+) · later years (\d+)\.\n)?)?Source <t:(\d{1,12}):R> · 5-minute target; fresh for 15 minutes\.\nSource claims only; not attendance or historical totals\.$/);
 if(!m)fail('LIVE_FIELD');
 const [total,kings,partner,external,unclassified,elapsed,completed,cancelled,confirmedSlots,undated]=m.slice(2,12).map(Number);
 const stamp=Number(m[23]);
 if(m[12]!==undefined){
  const [total,currentMonth,nextMonth,laterMonths,undated,pendingEventLink]=m.slice(12,18).map(Number);
  const years=m[18]===undefined?{}:{currentYear:Number(m[19]),nextYear:Number(m[21]),laterYears:Number(m[22])};
  if(m[18]!==undefined&&(m[18]!==m[1].slice(0,4)||Number(m[20])!==Number(m[18])+1))fail('LIVE_FIELD');
  if(!require('./convoy-participation').trustedParticipationPlan({month:m[1],total,currentMonth,nextMonth,laterMonths,undated,pendingEventLink,...years}))fail('LIVE_FIELD');
 }
 if(!require('./event-live-planning').trustedStatistics({month:m[1],total,kings,partner,external,unclassified,elapsed,completed,cancelled,confirmedSlots,undated})||
    !Number.isSafeInteger(stamp)||stamp<=0)fail('LIVE_FIELD');
 return {name:LIVE_FIELD,value:f.value,inline:false};
}
function attachLiveField(embeds,field){
 if(retainedLiveField(embeds)&&!field)fail('LIVE_FIELD');
 const next=embeds.map(e=>normal(e.title)==='kingslogisticsconvoystatistics'?
  {...e,fields:[...(e.fields||[]).filter(f=>f.name!==LIVE_FIELD),...(field?[field]:[])]}:e);
 checkEmbedBudget(next);
 return next;
}
// Discord GET adds rich type, zero default embed flags and an empty
// content scan version (confirmed by the read-only live schema diagnostic).
// These are response metadata, not content to send in PATCH. Never discard unknown or
// non-default metadata or any media, link, author, footer or field content.
// Only API-defined structural categories, never field values, names,
// URLs, IDs, Discord content, arbitrary keys or the full message.
function safeEmbedShapeDiagnostic(embeds){
 const base=new Set(['type','flags','title','description','color','fields','footer','timestamp']);
 const known=['url','author','image','thumbnail','video','provider','id','content_scan_version','content_scan_metadata'];
 const shapes=Object.fromEntries(known.map(key=>[key,{empty:0,present:0}]));
 let unknown=0;
 for(const e of Array.isArray(embeds)?embeds:[]){
  if(!e||typeof e!=='object')continue;
  for(const key of Object.keys(e)){
   if(base.has(key))continue;
   if(!known.includes(key)){unknown++;continue;}
   if(e[key]===null||e[key]===''||e[key]===0)shapes[key].empty++;
   else shapes[key].present++;
  }
 }
 return 'unknown='+unknown+' '+known.map(key=>key+'='+shapes[key].empty+'/'+shapes[key].present).join(' ');
}
function writableStatsEmbeds(embeds){
 if(!Array.isArray(embeds))fail('LIVE_PANEL_SHAPE');
 return embeds.map(e=>{
  const allowed=['type','flags','content_scan_version','title','description','color','fields','footer','timestamp'];
  if(!e||Object.keys(e).some(k=>!allowed.includes(k))){
   console.warn('CONVOY_STATISTICS_EMBED_SCHEMA_ONLY '+safeEmbedShapeDiagnostic(embeds));
   fail('LIVE_PANEL_EMBED_PROPERTIES');
  }
  if((e.type!==undefined&&e.type!=='rich')||(e.flags!==undefined&&e.flags!==0)||
     (e.content_scan_version!==undefined&&e.content_scan_version!==null&&e.content_scan_version!==0&&e.content_scan_version!==''))fail('LIVE_PANEL_EMBED_METADATA');
  if(e.footer&&Object.keys(e.footer).some(k=>k!=='text'))fail('LIVE_PANEL_FOOTER_PROPERTIES');
  if((e.fields||[]).some(f=>Object.keys(f).some(k=>!['name','value','inline'].includes(k))))fail('LIVE_PANEL_FIELD_PROPERTIES');
  if(e.timestamp!==undefined&&!Number.isFinite(Date.parse(e.timestamp)))fail('LIVE_PANEL_SHAPE');
  const {type,flags,content_scan_version,...writable}=e;
  return writable;
 });
}
function stableLiveEmbeds(embeds){
 return writableStatsEmbeds(embeds).map(e=>({...stableEmbed(e),timestamp:e.timestamp===undefined?null:Date.parse(e.timestamp)}));
}
async function publishLiveProjection({get,patch,target,live,runId,document,now=Date.now(),clock=()=>now}){
 if(!target.ownerMatches||typeof runId!=='string'||live?.runId!==runId)fail('LIVE_GENERATION');
 const field=sourceSnapshotField(live,now);
 const route='/channels/'+target.channel+'/messages/'+target.message.id;
 const before=await get(route);
 const matches=m=>m?.id===target.message.id&&m.channel_id===target.channel&&m.author?.id===target.botId&&!m.webhook_id&&m.content===target.message.content;
 if(!matches(before)||!same(stableLiveEmbeds(before.embeds),stableLiveEmbeds(target.message.embeds))||
    !same(parsePanel(before),target.panel))fail('LIVE_PANEL_IDENTITY');
 // Re-check freshness after the actual Discord GET, before any PATCH.
 sourceSnapshotField(live,clock());
 const embeds=attachConfirmedYears(attachLiveField(writableStatsEmbeds(before.embeds),field),document,now);
 const expected=stableLiveEmbeds(embeds);
 if(!same(parsePanel({embeds}),target.panel))fail('LIVE_HISTORICAL_DRIFT');
 const unchanged=same(stableLiveEmbeds(before.embeds),expected);
 if(!unchanged)await patch(route,{embeds,allowed_mentions:{parse:[]}});
 const stored=await get(route);
 if(!matches(stored)||!same(stableLiveEmbeds(stored.embeds),expected)||
    !same(parsePanel(stored),target.panel))fail('LIVE_PANEL_READBACK');
 sourceSnapshotField(live,clock());
 return {unchanged};
}
function stableEmbed(e){
 return {title:e.title,description:e.description||'',color:e.color??null,fields:(e.fields||[]).map(f=>({name:f.name,value:f.value,inline:!!f.inline})),footer:e.footer?.text||''};
}
async function publishProjection({get,patch,target,preview,report,document,baseline=target.panel,now=Date.now()}){
 if(!target.ownerMatches)fail();
 const embeds=attachConfirmedYears(attachLiveField(renderEmbeds(baseline,preview,report,now),retainedLiveField(target.message.embeds)),document,now);
 const route='/channels/'+target.channel+'/messages/'+target.message.id;
 const before=await get(route);
 if(before?.id!==target.message.id||before.channel_id!==target.channel||before.author?.id!==target.botId||before.webhook_id||
 JSON.stringify(before.embeds)!==JSON.stringify(target.message.embeds)||before.content!==target.message.content)fail();
 const expected=JSON.stringify(embeds.map(stableEmbed));
 const unchanged=JSON.stringify(before.embeds.map(stableEmbed))===expected;
 if(!unchanged)await patch(route,{embeds,allowed_mentions:{parse:[]}});
 const stored=await get(route);
 if(stored?.id!==target.message.id||stored.channel_id!==target.channel||stored.author?.id!==target.botId||stored.webhook_id||
 stored.content!==before.content||JSON.stringify(stored.embeds.map(stableEmbed))!==expected)fail();
 const actual=parsePanel(stored);
 if(!equal(actual.total,preview.total))fail();
 return {total:actual.total,unchanged};
}
async function publishConfirmed({get,patch,document,report,now=Date.now()}){
 const target=await discover(get);
 const preview=confirmedMonthPreview(target.panel,document,now);
 return {...await publishProjection({get,patch,target,preview,report,document,now}),monthCount:document.months.length};
}
async function main(){
 const token=process.env.DISCORD_BOT_TOKEN;
 if(!token)fail();
 const get=async route=>{
  const res=await fetch(API+route,{method:'GET',redirect:'error',headers:{Authorization:'Bot '+token},signal:AbortSignal.timeout(20000)});
  if(!res.ok)fail();return res.json();
 };
 const report=JSON.parse(fs.readFileSync('data/monthly-report-state.json','utf8'));
 const ownerMonths=JSON.parse(fs.readFileSync('data/convoy-statistics-confirmed-months.json','utf8'));
 if(process.argv[2]==='publish-confirmed'){
  const patch=async(route,body)=>{
   const res=await fetch(API+route,{method:'PATCH',redirect:'error',headers:{Authorization:'Bot '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
   if(!res.ok)fail();return res.json();
  };
  // Once the durable monthly producer owns the panel, the legacy owner-
  // correction path must not erase source evidence or invalidate its baseline.
  if(fs.existsSync('data/convoy-statistics-monthly-state.json')){
   const target=await discover(get);
   const preview=confirmedMonthPreview(target.panel,ownerMonths);
   if(!target.ownerMatches||preview.changes.some(x=>x.delta!==0||x.platformReconciliationRequired)){
    console.error('Existing durable monthly state requires reconciliation of owner corrections before publication.');
    fail();
   }
   console.log('CONVOY_STATISTICS_OWNER_TOTALS_ALREADY_REFLECTED; durable monthly publisher retained; no Discord write.');
   return;
  }
  const result=await publishConfirmed({get,patch,document:ownerMonths,report});
  console.log('CONVOY_STATISTICS_STORED_READBACK_VERIFIED total='+result.total.total+' kings='+result.total.kings+' external='+result.total.external+' unchanged='+result.unchanged);
  return;
 }
 const {panel,ownerMatches}=await discover(get);
 const state=decryptEventState(JSON.parse(fs.readFileSync('data/event-leadership-report-state.json','utf8')),process.env.EVENT_LEADERSHIP_STATE_KEY);
 const result=reconciliation(panel,state,report);
 const preview=confirmedMonthPreview(panel,ownerMonths);
 for(const row of preview.changes)console.log('CONVOY_STATISTICS_CONFIRMED_MONTH '+row.key+' confirmed='+row.confirmed+' previous='+row.previous+' delta='+row.delta+' platformPending='+row.platformReconciliationRequired);
 console.log('CONVOY_STATISTICS_CONFIRMED_PREVIEW total='+preview.total.total+' kings='+preview.total.kings+' external='+preview.total.external+' publicationAuthorized=false');
 console.log('CONVOY_STATISTICS_EXISTING_PANEL_VERIFIED total='+panel.total.total+' kings='+panel.total.kings+' external='+panel.total.external+' sameBotOwner='+ownerMatches);
 console.log('CONVOY_STATISTICS_RECONCILIATION '+Object.entries(result).map(([k,v])=>k+'='+v).join(' '));
 const open=currentMonthParticipation(state.durableEventHistory);
 console.log('CONVOY_STATISTICS_CURRENT_MONTH '+open.key+' participated='+open.participated+' kings='+open.kings+' external='+open.external+' classificationPending='+open.unclassified+' publicationAuthorized=false');
 console.log('CONVOY_STATISTICS_READ_ONLY no publication or cleanup authorized');
}
function safeStatisticsStage(error){
 const match=String(error?.message||'').match(/^Convoy Statistics source or reconciliation unverified ([A-Z_]+)$/);
 const allowed=new Set(['BOT_IDENTITY','CHANNEL_INVENTORY','BOT_OR_CHANNEL_INVENTORY','CHANNEL_MATCH','CHANNEL_IDENTITY','HISTORY_READ','HISTORY_SHAPE','HISTORY_CURSOR','PANEL_CANDIDATE','PANEL_READ','PANEL_IDENTITY','PANEL_FORMAT','HISTORICAL_LEDGER_STALE','OWNER_ANNUAL','LIVE_GENERATION','LIVE_FIELD','LIVE_PANEL_SHAPE','LIVE_PANEL_EMBED_PROPERTIES','LIVE_PANEL_EMBED_METADATA','LIVE_PANEL_FOOTER_PROPERTIES','LIVE_PANEL_FIELD_PROPERTIES','LIVE_PANEL_IDENTITY','LIVE_HISTORICAL_DRIFT','LIVE_PANEL_READBACK']);
 return match&&allowed.has(match[1])?match[1]:'UNCLASSIFIED';
}
if(require.main===module)main().catch(error=>{console.error('CONVOY_STATISTICS_EXISTING_PANEL_UNVERIFIED '+safeStatisticsStage(error));process.exitCode=1;});
module.exports={attachConfirmedYears,ANNUAL_FIELD,parsePanel,reconciliation,discover,confirmedMonthPreview,renderEmbeds,publishConfirmed,publishProjection,publishLiveProjection,sourceSnapshotField,retainedLiveField,safeEmbedShapeDiagnostic,LIVE_FIELD,tuple,sum,equal,safeStatisticsStage};
