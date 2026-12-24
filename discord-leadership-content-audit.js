'use strict';
// Read-only audit of the five CURRENT consolidated Kings Leadership embeds.
// Excludes deprecated daily/weekly/monthly Legacy reports and external bots.
// Never log Discord message bodies, member identifiers, user names or credentials.
const fs=require('node:fs');
const path=require('node:path');
const API='https://discord.com/api/v10';
const TOKEN=process.env.DISCORD_BOT_TOKEN || '';
const ID=/^\d{17,22}$/;
const CONTRACTS=Object.freeze([
 {key:'driver',channel:'1551675577226887229',title:'Kings Driver Leadership Dashboard',
  description:['Discord membership and original registration only','No platform or inactivity monitoring'],
  fields:['Current Drivers','Register Review'],
  retiredDriver:true,
  footer:'Kings Logistics • Driver Leadership • Advisory only'},
 {key:'hr',channel:'1383508442857340969',title:'Kings HR Leadership Dashboard',
  description:['Discord-only membership','GalaxyBot HR tickets and authorized human decisions','no reply, reaction or command is required here'],
  fields:['Discord Driver & HR Overview','Kings Driver Registration — HR Review','Confirmed Recruiting — HR Only'],
  retiredDriver:true,
  footer:'Kings Logistics • HR Leadership • Information only'},
 {key:'staff',channel:'1551675877178474526',title:'Kings Staff Leadership — Live Role Overview',
  description:['Current Discord Staff hierarchy roles only','does NOT prove an HR-approved Staff appointment'],
  fields:['Total unique Staff hierarchy members','Staff hierarchy','Position / department coverage','Department assignments (hierarchy Staff)',
    '14-day Staff Trial','Staff statistics (UTC)','Staff review priorities','Role and department access review',
    'Department responsibility routing','Staff awards — manual monthly review','Staff appointment / HR authorization'],
  retiredStaff:true,
  footer:'Kings Logistics • Verified Discord role snapshot • Advisory only'},
 {key:'event',channel:'1551675735633297418',title:'Kings Event Leadership Dashboard',
  description:['Verified convoy attendance/history remains a separate statistics dataset'],
  fields:['Live Overview','Last Completed Week','Last Completed Month'],
  footer:'Kings Logistics • Event Leadership • Internal operations'},
 {key:'management',channel:'1492936683304517792',title:'Kings Management Leadership Dashboard',
  description:['Driver membership uses Discord only','Staff and Event sources remain separately labelled','Staff uses verified Discord role observations'],
  retiredStaff:true,
  fields:['Discord Drivers — Live','HR — Live','Discord Staff — Current Roles','Discord Staff — Observed Changes (UTC Today)','Events — Live','Last Completed Week','Last Completed Month'],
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
  return {...doc.messageIds,staff};
 }catch{return null;}
}
function verifyEmbed(message,def,botId,messageId){
 if(!validId(messageId)||!validId(botId)||String(message?.id||'')!==String(messageId)||
    String(message?.channel_id||'')!==String(def.channel)||
    String(message?.author?.id||'')!==String(botId))
    return 'message-identity-unverified';
 if(!Array.isArray(message.embeds))return 'embed-unavailable';
 const embeds=message.embeds.filter(e=>String(e?.title||'').includes(def.title));
 if(embeds.length!==1)return 'dashboard-title-missing-or-ambiguous';
 const embed=embeds[0];
 if(!def.description.every(piece=>String(embed.description||'').includes(piece)))
    return 'dashboard-source-qualification-missing';
 const fields=Array.isArray(embed.fields)?embed.fields:[];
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
async function main(){
 const results=await audit(fetch,stateIds(),process.env.KINGS_LEADERSHIP_AUDIT_SCOPE||'all');
 for(const item of results)
  console.log('[Kings Leadership Content] '+item.key+': '+item.status+' ('+item.reason+')');
 const count=results.filter(x=>x.status==='VERIFIED').length;
 console.log('Kings consolidated Leadership content verified: '+count+'/'+results.length);
 console.log('Only fixed current dashboards were audited; old reports and private personnel decisions remain unverified.');
 if(count!==results.length)throw Error('Kings Leadership current content audit incomplete');
}
if(require.main===module)main().catch(()=>{
 console.error('Kings Leadership content read-only audit incomplete (no Discord write attempted)');
 process.exitCode=1;
});
module.exports={CONTRACTS,validId,stateIds,verifyEmbed,audit,contractsForScope,verifyCoordinatedPersonnel};
