'use strict';
// Read-only audit of the five CURRENT consolidated Kings Leadership embeds.
// Excludes deprecated daily/weekly/monthly Legacy reports and external bots.
// Never log Discord message bodies, member identifiers, user names or credentials.
const fs=require('node:fs');
const path=require('node:path');
const API='https://discord.com/api/v10';
const TOKEN=process.env.DISCORD_BOT_TOKEN || '';
const ID=/^\d{17,22}$/;
const {DEFAULT_GUILD,TARGETS,normalizeChannelName}=require('./kings-discord-channel-source');
const {isRegistrationOverviewCandidate}=require('./driver-registration-overview');
const CONTRACTS=Object.freeze([
 {key:'driver',channel:'1551675577226887229',title:'Kings Driver Leadership Dashboard',
  description:['Discord membership and original registration only','No platform or inactivity monitoring'],
  fields:['Current Drivers','Register Review','Original Membership Duration','Loyalty — Role Review','Driver Awards — Manual Review','Last Completed Week — Driver role observations','Last Completed Month — Driver role observations','Member Updates & Support'],
  retiredDriver:true,
  footer:'Kings Logistics • Driver Leadership • Advisory only'},
 {key:'hr',channel:'1383508442857340969',title:'Kings HR Leadership Dashboard',
  description:['Discord-only membership','GalaxyBot HR tickets and authorized human decisions','no reply, reaction or command is required here'],
  fields:['Discord Driver & HR Overview','Kings Driver Registration — HR Review','Last Completed Week — HR evidence','Confirmed Recruiting — HR Only'],
  retiredDriver:true,
  footer:'Kings Logistics • HR Leadership • Information only'},
 {key:'staff',channel:'1551675877178474526',title:'Kings Staff Leadership — Live Role Overview',
  description:['Current Discord Staff hierarchy roles only','does NOT prove an HR-approved Staff appointment'],
  fields:['Total unique Staff hierarchy members','Staff hierarchy','Department assignments (hierarchy Staff)',
    '14-day Staff Trial','Staff statistics (UTC)','Staff review priorities','Role and department access review',
    'Department responsibility routing','Staff awards — manual monthly review','Staff appointment / HR authorization'],
  retiredStaff:true,
  footer:'Kings Logistics • Verified Discord role snapshot • Advisory only'},
 {key:'event',channel:'1551675735633297418',title:'Kings Event Leadership Dashboard',
  description:['Verified convoy attendance/history remains a separate statistics dataset'],
  fields:['Live Overview','Next Staff Step','Original Records to Fix','Original Records — UTC departure','Event Operations — Manual Staff Progress','Event Capacity — Advisory Review','Event History — Decision Evidence Review','Invitation Tracker — Source Review','Last Completed Week','Last Completed Month'],
  footer:'Kings Logistics • Event Leadership • Internal operations'},
 {key:'management',channel:'1492936683304517792',title:'Kings Management Leadership Dashboard',
  description:['Driver membership uses Discord only','Staff and Event sources remain separately labelled','Staff uses verified Discord role observations'],
  retiredStaff:true,
  fields:['Discord Drivers — Live','HR — Live','Discord Staff — Current Roles','Discord Staff — Observed Changes (UTC Today)','Events — Live','Last Completed Week — Driver role observations','Last Completed Month — Driver role observations','Last Completed Week — Event source','Last Completed Month — Event source','Last Completed Week — Discord Staff','Last Completed Month — Discord Staff'],
  retiredDriver:true,
  footer:'Kings Logistics • Management Control • One-message dashboard'}
]);

function validId(value){return ID.test(String(value||''));}
function stateIds(dir=path.join(__dirname,'data')){
 try{
  const doc=JSON.parse(fs.readFileSync(path.join(dir,'leadership-dashboard-state.json'),'utf8'));
  if(!doc?.messageIds||typeof doc.messageIds!=='object')return null;
  let staff=null;
  try{
   const canonical=JSON.parse(fs.readFileSync(path.join(dir,'staff-leadership-live-overview.json'),'utf8'));
   if(canonical?.version===1&&canonical.channelId===CONTRACTS.find(d=>d.key==='staff').channel&&validId(canonical.messageId))
    staff=canonical.messageId;
  }catch{}
  return {...doc.messageIds,staff,eventGuide:doc.eventGuideMessageId||null};
 }catch{return null;}
}
function verifyEmbed(message,def,botId,messageId){
 if(!validId(messageId)||!validId(botId)||String(message?.id||'')!==String(messageId)||
    String(message?.channel_id||'')!==String(def.channel)||
    String(message?.author?.id||'')!==String(botId))
    return 'message-identity-unverified';
 if(!Array.isArray(message.embeds))return 'embed-unavailable';
 const embeds=message.embeds.filter(e=>String(e?.title||'').includes(def.title));
 if(embeds.length!==1||message.embeds.length!==1)return 'dashboard-title-missing-or-ambiguous';
 const embed=embeds[0];
 if(embed.color!==0x182dff)return 'dashboard-brand-color-unexpected';
 if(!def.description.every(piece=>String(embed.description||'').includes(piece)))
    return 'dashboard-source-qualification-missing';
 const fields=Array.isArray(embed.fields)?embed.fields:[];
 if(fields.length>25||new Set(fields.map(f=>f?.name)).size!==fields.length||
    fields.some(f=>typeof f?.name!=='string'||!f.name.trim()||f.name.length>256||typeof f?.value!=='string'||!f.value.trim()||f.value.length>1024))
    return 'dashboard-field-layout-invalid';
 const size=String(embed.title||'').length+String(embed.description||'').length+String(embed.footer?.text||'').length+
    fields.reduce((n,f)=>n+f.name.length+f.value.length,0);
 if(size>6000)return 'dashboard-embed-budget-exceeded';
 if(def.key==='event'&&fields.some(f=>/Private Review Codes|Discord Staff Commands/.test(f.name)))return 'restricted-event-field-present';
 if(def.retiredDriver&&(/\bLOA\b/i.test(String(embed.description||''))||
    fields.some(f=>/\bLOA\b|VTC Drivers \*\*|Online \*\*/i.test(String(f.name||'')+' '+String(f.value||'')))))
    return 'retired-driver-content-present';
 if(def.retiredStaff&&(/TruckersMP|VTC Staff Classification/i.test(String(embed.description||''))||
    fields.some(f=>/TruckersMP|VTC Staff Classification/i.test(String(f.name||'')+' '+String(f.value||'')))))return 'retired-staff-content-present';
 if(!def.fields.every(piece=>fields.some(f=>String(f?.name||'').includes(piece)&&
    typeof f?.value==='string'&&f.value.trim().length)))
    return 'dashboard-required-fields-missing';
 if(String(embed.footer?.text||'')!==def.footer)
    return 'dashboard-footer-unexpected';
 const at=Date.parse(embed.timestamp||'');
 if(!Number.isFinite(at)||at>Date.now()+300000)
    return 'dashboard-source-timestamp-invalid';
 return null;
}
async function json(route,transport=fetch){
 const resp=await transport(API+route,{
  method:'GET',
  headers:{Authorization:'Bot '+TOKEN,Accept:'application/json'},
  signal:AbortSignal.timeout(15000)
 });
 if(!resp.ok)throw Error('discord-get-unavailable');
 const doc=await resp.json();
 if(!doc||typeof doc!=='object')throw Error('discord-get-invalid');
 return doc;
}
function contractsForScope(scope='all'){
 if(scope==='all')return CONTRACTS;
 if(scope==='non-event'||scope==='coordinated-personnel')return CONTRACTS.filter(def=>def.key!=='event');
 throw Error('dashboard-audit-scope-invalid');
}
// Only compare aggregate fields in memory. An unavailable source is not
// evidence of agreement, even when all three cards say "Unavailable".
function verifyCoordinatedPersonnel(embeds,now=Date.now()){
 const field=(key,name)=>embeds[key]?.fields?.find(f=>String(f.name).includes(name))?.value||'';
 const driver=field('driver','Current Drivers');
 const hr=field('hr','Discord Driver & HR Overview');
 const management=field('management','Discord Drivers — Live');
 const match=driver.match(/^Discord Kings Drivers \*\*(\d+)\*\* • Trials \*\*(\d+)\*\* • Original records \*\*(\d+)\/(\d+)\*\*\nSource <t:(\d+):R>\.$/);
 const fresh=(t,age)=>Number.isSafeInteger(Number(t))&&Number(t)*1000<=now&&now-Number(t)*1000<=age;
 if(!match||driver!==hr||driver!==management||match[1]!==match[4]||Number(match[3])>Number(match[1])||!fresh(match[5],3*60*60*1000))
   return 'driver-live-source-not-coordinated';
 // This asserts the displayed anonymous period projection is identical in
 // both cards, including explicit unknowns. It never certifies coverage.
 for(const name of ['Last Completed Week — Driver role observations','Last Completed Month — Driver role observations']){
  const value=field('driver',name);
  if(!value||value!==field('management',name))return 'driver-period-projection-not-coordinated';
 }
 const staff=field('staff','Total unique Staff hierarchy members').match(/^\*\*(\d+)\*\*$/);
 const staffTime=field('staff','Staff statistics (UTC)').match(/Source: <t:(\d+):R> UTC\.$/);
 const mgmt=field('management','Discord Staff — Current Roles').match(/^Discord hierarchy Staff \*\*(\d+)\*\* · Statistics source <t:(\d+):R>\.$/);
 if(!staff||!staffTime||!mgmt||staff[1]!==mgmt[1]||staffTime[1]!==mgmt[2]||!fresh(staffTime[1],45*60000))
   return 'staff-statistics-generation-not-coordinated';
 return null;
}
async function audit(transport=fetch,ids=stateIds(),scope='all'){
 const contracts=contractsForScope(scope);
 if(!TOKEN)throw Error('bot-read-configuration-missing');
 if(!ids)throw Error('dashboard-state-not-readable');
 let botId;
 try{botId=(await json('/users/@me',transport)).id;}catch{throw Error('bot-identity-unverified');}
 if(!validId(botId))throw Error('bot-identity-unverified');
 const results=[],embeds={};
 for(const def of contracts){
  let reason;
  const msgId=ids[def.key];
  if(!validId(msgId))reason='stored-id-unavailable';
  else {
   try{
    const message=await json('/channels/'+def.channel+'/messages/'+msgId,transport);
    reason=verifyEmbed(message,def,botId,msgId);
    if(!reason&&scope==='coordinated-personnel')embeds[def.key]=message.embeds.find(e=>String(e.title).includes(def.title));
   }
   catch{reason='discord-message-unreadable';}
  }
  results.push(Object.freeze({key:def.key,status:reason?'UNVERIFIED':'VERIFIED',
   reason:reason||'current-dashboard-content-contract-matches'}));
 }
 if(scope==='coordinated-personnel'&&results.every(row=>row.status==='VERIFIED')){
  const reason=verifyCoordinatedPersonnel(embeds);
  if(reason)results[results.findIndex(row=>row.key==='management')]=Object.freeze({key:'management',status:'UNVERIFIED',reason});
  else results[results.findIndex(row=>row.key==='management')]=Object.freeze({key:'management',status:'VERIFIED',reason:'coordinated-personnel-generations-match'});
 }
 return results;
}
// Inventory existing system-owned embeds, independently of the direct
// fixed-message checks. Historical/other owned messages are review counts,
// not authorization to edit or delete them. No titles or message IDs logged.
async function inventoryOwnedEmbeds(transport=fetch,ids=stateIds(),maxPages=3,contracts=CONTRACTS){
 if(!TOKEN||!ids||!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>3)throw Error('dashboard-inventory-configuration-invalid');
 const bot=await json('/users/@me',transport);
 if(!validId(bot?.id))throw Error('bot-identity-unverified');
 const rows=[];
 for(const def of contracts){
  const row={key:def.key,status:'VERIFIED',coverage:'complete',ownedEmbeds:0,otherOwnedMessages:0,duplicateDashboardCandidates:0,otherOwnedStyleReview:0,foreignEmbedMessages:0,technicalAlertHistory:0,protectedReviewCandidates:0,monitorMessageCandidates:0,unclassifiedOwnedMessages:0,registrationOverviewCandidates:0};
  const seen=new Set();let before=null;
  try{
   for(let page=0;page<maxPages;page++){
    const messages=await json('/channels/'+def.channel+'/messages?limit=100'+(before?'&before='+before:''),transport);
    if(!Array.isArray(messages)||messages.length>100)throw Error('invalid-history-page');
    for(const m of messages){
     if(!validId(m?.id)||m.channel_id!==def.channel||seen.has(m.id)||!validId(m.author?.id)||
        (before!==null&&BigInt(m.id)>=BigInt(before)))throw Error('invalid-history-message');
     seen.add(m.id);before=m.id;
     const owned=m.author.id===bot.id&&!m.webhook_id;
     if(owned&&def.key==='system-monitor'&&/^(?:👑|<a?:Kings_Logistics_Logo:\d+>) \*\*Kings Systems — Live Monitor\*\*$/.test(String(m.content||'').split(/\r?\n/,1)[0]))row.monitorMessageCandidates++;
     if(!Array.isArray(m.embeds)||!m.embeds.length)continue;
     if(!owned){row.foreignEmbedMessages++;continue;}
     row.ownedEmbeds+=m.embeds.length;
     if(m.id===ids[def.key]||(def.key==='event'&&m.id===ids.eventGuide))continue;
     row.otherOwnedMessages++;
     if(def.title&&m.embeds.some(e=>String(e?.title||'').includes(def.title)))row.duplicateDashboardCandidates++;
     // Deliberately colored severity entries in the immutable technical alert
     // destination are history, not duplicate blue dashboards.
     if(m.embeds.length===1&&def.key==='system-alerts'&&isTechnicalAlert(m.embeds[0])){
      row.technicalAlertHistory++;continue;
     }
     if(def.key==='driver'&&isRegistrationOverviewCandidate(m,bot.id,def.channel))row.registrationOverviewCandidates++;
     else if(m.embeds.length===1&&isProtectedReviewCandidate(m.embeds[0]))row.protectedReviewCandidates++;
     else row.unclassifiedOwnedMessages++;
     if(m.embeds.length!==1||m.embeds.some(e=>!basicBrandLayout(e)))row.otherOwnedStyleReview++;
    }
    if(messages.length<100)break;
    if(page===maxPages-1)row.coverage='bounded';
   }
  }catch{row.status='UNVERIFIED';row.coverage='unverified';}
  rows.push(Object.freeze(row));
 }
 return rows;
}
// Only a baseline visual check for a non-canonical system-owned embed; its
// correctness, authorization and current data still require a specific contract.
function basicBrandLayout(e){return e?.color===0x182dff&&basicEmbedLayout(e);}
function basicEmbedLayout(e){
 const fields=e?.fields??[];
 return typeof e.title==='string'&&e.title.trim().length>0&&e.title.length<=256&&
  Array.isArray(fields)&&fields.length<=25&&new Set(fields.map(f=>f?.name)).size===fields.length&&
  fields.every(f=>typeof f?.name==='string'&&f.name.trim()&&f.name.length<=256&&typeof f?.value==='string'&&f.value.trim()&&f.value.length<=1024);
}
// Recognize only actual producer markers and severity colors. This is a
// format/type check, not validation of historical incident facts or delivery.
function isTechnicalAlert(e){
 const formats={
  '✅ Kings System Alert — Resolved':[0x57f287,'Kings Logistics • System Monitoring • Resolved automatically','Monitoring Status at Observation'],
  '🚨 Kings System Alert — Escalated':[0xed4245,'Kings Logistics • System Monitoring • Technical only','Action'],
  '🚨 Kings System Alert — Critical':[0xed4245,'Kings Logistics • System Monitoring • Technical only','Action'],
  '⚠️ Kings System Alert — Warning':[0xfee75c,'Kings Logistics • System Monitoring • Technical only','Action']
 };
 const format=Object.hasOwn(formats,e?.title)?formats[e.title]:null;
 return Boolean(format&&e.color===format[0]&&e.footer?.text===format[1]&&
  basicEmbedLayout(e)&&typeof e.description==='string'&&e.description.trim()&&
  e.fields?.length===1&&e.fields[0].name===format[2]&&Number.isFinite(Date.parse(e.timestamp)));
}
function isProtectedReviewCandidate(e){
 return (e?.title==='🔐 Kings Event Operations — Authorized Review'&&e.footer?.text==='Kings Logistics • Event Operations • Authorized review')||
   (e?.title==='👑 Kings Loyalty Roles — Private Review'&&e.footer?.text==='Kings Logistics • Private Loyalty review');
}
// Discover the actual named category using the immutable configured guild.
// Do not guess its identity if ambiguous; never log additional channel names/IDs.
async function discoverLeadershipCategory(transport=fetch){
 const channels=await json('/guilds/'+DEFAULT_GUILD+'/channels',transport);
 if(!Array.isArray(channels)||channels.some(c=>!validId(c?.id)||(c.guild_id!=null&&c.guild_id!==DEFAULT_GUILD))||new Set(channels.map(c=>c.id)).size!==channels.length)throw Error('category-inventory-invalid');
 const cats=channels.filter(c=>c.type===4&&normalizeChannelName(c.name)==='leadership-systems');
 if(cats.length>1)throw Error('leadership-category-not-unique');
 const known=new Set(CONTRACTS.map(d=>d.channel));
 const event=channels.find(c=>c.id===CONTRACTS.find(d=>d.key==='event').channel);
 const parent=channels.find(c=>c.id===event?.parent_id&&c.type===4);
 const anchored=parent&&channels.filter(c=>c.parent_id===parent.id&&known.has(c.id)).length>=2;
 const category=cats[0]||(anchored?parent:null);
 if(!category)throw Error('leadership-category-not-unique');
 const children=channels.filter(c=>c.parent_id===category.id);
 const mapped=children.filter(c=>known.has(c.id)).length;
 if(!mapped)throw Error('leadership-category-unbound');
 const extra=children.filter(c=>!known.has(c.id));
 const textChannels=extra.filter(c=>[0,5].includes(c.type));
 // Keep scope bounded and do not silently certify unsupported types or omitted channels.
 const aliases=new Set(['development-leadership','media-leadership','add-on-leadership','addon-leadership','driver-operations-leadership','event-operations','driver-loyalty-records']);
 const defs=textChannels.slice(0,12).map((c,i)=>{const n=normalizeChannelName(c.name);const pinned=TARGETS.find(t=>t.id===c.id&&t.types.includes(c.type));return {key:pinned?pinned.key:aliases.has(n)&&textChannels.filter(x=>normalizeChannelName(x.name)===n).length===1?n:'additional-channel-'+(i+1),channel:c.id};});
 return {mapped,children:children.length,extra:extra.length,unsupported:extra.length-textChannels.length,omitted:textChannels.length-defs.length,defs};
}
async function main(){
 const ids=stateIds(),scope=process.env.KINGS_LEADERSHIP_AUDIT_SCOPE||'all';
 const results=await audit(fetch,ids,scope);
 for(const item of results)
  console.log('[Kings Leadership Content] '+item.key+': '+item.status+' ('+item.reason+')');
 const count=results.filter(x=>x.status==='VERIFIED').length;
 console.log('Kings consolidated Leadership content verified: '+count+'/'+results.length);
 console.log('Only fixed current dashboards received content-contract checks; old reports and private personnel decisions remain unverified.');
 if(scope==='all'){
  const inventory=await inventoryOwnedEmbeds(fetch,ids);
  for(const row of inventory)console.log('[Kings Leadership Embed Inventory] '+row.key+': '+row.status+' coverage='+row.coverage+' ownedEmbeds='+row.ownedEmbeds+' otherOwnedMessages='+row.otherOwnedMessages+' duplicateDashboardCandidates='+row.duplicateDashboardCandidates+' otherOwnedStyleReview='+row.otherOwnedStyleReview+' foreignEmbedMessages='+row.foreignEmbedMessages+' technicalAlertHistory='+row.technicalAlertHistory+' protectedReviewCandidates='+row.protectedReviewCandidates+' unclassifiedOwnedMessages='+row.unclassifiedOwnedMessages+' registrationOverviewCandidates='+row.registrationOverviewCandidates);
  console.log('Inventory up to 300 recent messages per mapped channel. Other owned messages require review; no historic content certified or changed.');
  if(inventory.some(row=>row.status!=='VERIFIED'))throw Error('Leadership embed inventory incomplete');
  try{
   const category=await discoverLeadershipCategory(fetch);
   const additional=await inventoryOwnedEmbeds(fetch,ids,3,category.defs);
   console.log('[Kings Leadership Category] children='+category.children+' mapped='+category.mapped+' additional='+category.extra+' unsupported='+category.unsupported+' omitted='+category.omitted);
   for(const row of additional)console.log('[Kings Leadership Additional] '+row.key+': '+row.status+' coverage='+row.coverage+' ownedEmbeds='+row.ownedEmbeds+' otherOwnedStyleReview='+row.otherOwnedStyleReview+' foreignEmbedMessages='+row.foreignEmbedMessages+' technicalAlertHistory='+row.technicalAlertHistory+' protectedReviewCandidates='+row.protectedReviewCandidates+' monitorMessageCandidates='+row.monitorMessageCandidates+' unclassifiedOwnedMessages='+row.unclassifiedOwnedMessages+' contentContract=UNVERIFIED');
   if(category.unsupported||category.omitted||[...inventory,...additional].some(r=>r.status!=='VERIFIED'||r.coverage!=='complete'))console.log('[Kings Leadership Category] coverage=PARTIAL');
   else console.log('[Kings Leadership Category] inventory=COMPLETE (additional content contracts not certified)');
  }catch{console.log('[Kings Leadership Category] coverage=UNVERIFIED (category identity or inventory unavailable)');}
 }
 if(count!==results.length)throw Error('Kings Leadership current content audit incomplete');
}
if(require.main===module)main().catch(()=>{
 console.error('Kings Leadership content read-only audit incomplete (no Discord write attempted)');
 process.exitCode=1;
});
module.exports={CONTRACTS,validId,stateIds,verifyEmbed,audit,contractsForScope,verifyCoordinatedPersonnel,inventoryOwnedEmbeds,basicBrandLayout,isTechnicalAlert,isProtectedReviewCandidate,discoverLeadershipCategory};
