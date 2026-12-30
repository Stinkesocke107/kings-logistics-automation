'use strict';
require('./kings-branding').installDiscordBranding();
const {trackApiOperation}=require('./api-resilience');
const fs=require('node:fs'),path=require('node:path');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {createDiscordGet}=require('./kings-discord-read');
const {discordBoosterCount}=require('./kings-non-event-contracts');
const {resolveDriverMembershipRoles}=require('./driver-welcome-register-review');
const {readScope}=require('./driver-management-discord-migration');
const {endpoint,verifyDestination}=require('./discord-webhook-destination-audit');
const {validateSnapshot,validateState,initialize,transition,acknowledge,key}=require('./discord-milestone-state');
const {GUILD_ID}=require('./driver-register-completeness');
const ID=/^[1-9]\d{16,19}$/;
const FILE=path.join(__dirname,'data','milestones.json'),QUEUE=path.join(__dirname,'data','changelog-queue.json'),DRIVER=path.join(__dirname,'data','driver-management-summary.json');
const USER_AGENT='Kings Discord Milestones/3.0';
function read(f){try{return JSON.parse(fs.readFileSync(f,'utf8'));}catch{throw Error('Required milestone source or journal unreadable; refusing reset.');}}
function write(f,s){const tmp=f+'.tmp';fs.writeFileSync(tmp,JSON.stringify(s,null,2)+'\n');fs.renameSync(tmp,f);}
function makeGet(token,transport=fetch){
 return createDiscordGet({token,userAgent:USER_AGENT,transport,trackOperation:operation=>trackApiOperation('Discord Milestones',operation)});
}
function project({roles,members,summary,at}){
 const {driverRole,trialRole}=resolveDriverMembershipRoles(roles,{requireTrial:true});
 let community=0,drivers=0,trials=0,bots=0;const ids=new Set();
 for(const m of members){
   if(!ID.test(String(m?.user?.id))||ids.has(m.user.id)||!Array.isArray(m.roles)||
      m.roles.some(role=>!ID.test(String(role)))||
      (m.user.bot!==undefined&&typeof m.user.bot!=='boolean'))throw Error('Discord milestone roster incomplete.');
   ids.add(m.user.id);
   if(m.user.bot===true){bots++;continue;}
   community++;
   if(m.roles.includes(driverRole.id))drivers++;
   else if(m.roles.includes(trialRole.id))trials++;
 }
 if(summary?.version!==4||summary.source!=='discord-kings-driver-role'||summary.loaRetired!==true||
    summary.currentDrivers!==drivers||summary.trialOnly!==trials||summary.registeredKingsDates!==drivers||
    summary.unregisteredDrivers!==0)throw Error('Driver register and current Discord cohort disagree; hold milestones.');
 return validateSnapshot({at,registerAt:summary.updatedAt,community,drivers,trials,bots});
}
async function observe({get,summary,now=new Date()}){
 const [roles,members]=await Promise.all([get('/guilds/'+GUILD_ID+'/roles'),readCompleteGuildMembers(get,GUILD_ID)]);
 const at=now.toISOString(),snapshot=project({roles,members,summary,at});
 // Use the same verified roster. No extra Discord requests or separate
 // subscriber journal; the optional aggregate is not a milestone cohort.
 return validateSnapshot({...snapshot,boosterMembers:discordBoosterCount(roles,members,at)});
}
function payload(cohort,n,newsRole){
 if(!ID.test(String(newsRole)))throw Error('Existing milestone notification role unavailable.');
 const label=cohort==='community'?'DISCORD COMMUNITY MEMBERS':'KINGS DRIVERS';
 const pretty=n.toLocaleString('en-US');
 return {content:'<@&'+newsRole+'>',allowed_mentions:{parse:[],roles:[newsRole]},
  embeds:[{title:'👑 '+pretty+' '+label,color:0x182DFF,
   description:(cohort==='community'?'Our Kings Logistics Discord community has reached **'+pretty+' members** (excluding bots)!':'Kings Logistics has reached **'+pretty+' confirmed Kings Drivers**!')+
   '\n\nThank you for being part of the Kings Family and for helping our community grow.\n\n**Connecting the world, creating friendships.** <:kings_heart:1500949819110326352>',
   footer:{text:'Kings Logistics • Milestone '+key(cohort,n)}}]};
}
function isExact(m,{webhook,channel,cohort,n,newsRole}){
 const p=payload(cohort,n,newsRole),e=m?.embeds?.[0],wanted=p.embeds[0];
 return !!(ID.test(String(m?.id))&&m.channel_id===channel&&m.webhook_id===webhook&&m.content===p.content&&
  m.embeds?.length===1&&e?.title===wanted.title&&e.description===wanted.description&&e.color===wanted.color&&
  e.footer?.text===wanted.footer.text&&!m.attachments?.length&&!m.components?.length&&
  m.mention_everyone===false&&Array.isArray(m.mentions)&&m.mentions.length===0&&
  Array.isArray(m.mention_roles)&&m.mention_roles.every(id=>id===newsRole)&&m.mention_roles.length<=1);
}
async function destination({get,webhookUrl,transport=fetch}){
 const conf=endpoint(webhookUrl);
 if(!conf)throw Error('Existing milestone webhook configuration invalid.');
 const [r,channels]=await Promise.all([transport(conf.url,{method:'GET',signal:AbortSignal.timeout(15000),redirect:'error'}),get('/guilds/'+GUILD_ID+'/channels')]);
 if(!r.ok)throw Error('Existing milestone webhook metadata unavailable.');
 const meta=await r.json();if(!Array.isArray(channels)||verifyDestination(meta,conf,channels,GUILD_ID))throw Error('Existing milestone webhook destination unverified.');
 return {url:conf.url,webhook:conf.id,channel:meta.channel_id};
}
async function recover(state,{get,webhook,channel,newsRole}){
 const p=state.pending,seen=new Set(),matches=[];let before=null,complete=false;
 for(let page=0;page<3;page++){
  const rows=await get('/channels/'+channel+'/messages?limit=100'+(before?'&before='+before:''));
  if(!Array.isArray(rows)||rows.length>100)throw Error('Milestone history incomplete.');
  for(const m of rows){
   if(!ID.test(String(m?.id))||m.channel_id!==channel||seen.has(m.id)||(before&&BigInt(m.id)>=BigInt(before)))throw Error('Milestone history inconsistent.');
   seen.add(m.id);before=m.id;
   if(m.embeds?.some(e=>e.footer?.text==='Kings Logistics • Milestone '+key(p.cohort,p.threshold))){
    if(!isExact(m,{webhook,channel,cohort:p.cohort,n:p.threshold,newsRole})||!Number.isFinite(Date.parse(m.timestamp))||Date.parse(m.timestamp)<Date.parse(p.at))throw Error('Milestone marker has conflicting identity/content.');
    matches.push(m);
   }
  }
  if(rows.length<100||rows.some(m=>Date.parse(m.timestamp)<Date.parse(p.at)-60000)){complete=true;break;}
 }
 if(!complete||matches.length!==1)throw Error('Pending milestone: no unique stored receipt; do not retry publication.');
 const m=await get('/channels/'+channel+'/messages/'+matches[0].id);
 if(m?.id!==matches[0].id||Date.parse(m.timestamp)!==Date.parse(matches[0].timestamp)||
    !isExact(m,{webhook,channel,cohort:p.cohort,n:p.threshold,newsRole}))throw Error('Milestone receipt changed.');
 return acknowledge(state,m.id,new Date(m.timestamp).toISOString());
}
async function deliver(state,{get,transport=fetch,dest,newsRole,claim,verifyLive}){
 validateState(state);const p=state.pending;
 if(!p||p.claim!==claim)throw Error('Milestone not claimed by this exact persisted run; no POST.');
 // The source is reverified after the durable claim. Exact original register
 // coverage is checked through the existing protected read-only source.
 const current=await verifyLive();
 if(current[p.cohort]<p.threshold)throw Error('Milestone threshold no longer reached; keep claim for review.');
 const body=payload(p.cohort,p.threshold,newsRole);
 const res=await transport(dest.url+'?wait=true',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!res.ok)throw Error('Milestone publication unconfirmed; never retry the POST automatically.');
 const m=await res.json();
 if(!isExact(m,{...dest,cohort:p.cohort,n:p.threshold,newsRole}))throw Error('Milestone response not exact; hold claim for readback.');
 const stored=await get('/channels/'+dest.channel+'/messages/'+m.id);
 if(stored?.id!==m.id||Date.parse(stored.timestamp)!==Date.parse(m.timestamp)||
    !isExact(stored,{...dest,cohort:p.cohort,n:p.threshold,newsRole}))throw Error('Milestone readback unverified; hold claim.');
 return acknowledge(state,stored.id,new Date(stored.timestamp).toISOString());
}
function projectChangelogQueue(raw,entry,history){
 const arr=raw===undefined?[]:Array.isArray(raw)?raw:raw?.entries;
 if(!Array.isArray(arr))throw Error('Changelog queue format invalid.');
 if(arr.some(e=>!e||typeof e.category!=='string'||typeof e.text!=='string'||!e.text.trim()))throw Error('Changelog queue contains an invalid entry.');
 if(!entry||entry.status!=='published'||!ID.test(String(entry.messageId)))throw Error('Milestone must have an exact stored receipt before changelog.');
 const source='discord-milestone-'+key(entry.cohort,entry.threshold);
 const releases=history===undefined?[]:history?.changelogs;
 if(!Array.isArray(releases)||releases.some(r=>!Array.isArray(r?.entries)))throw Error('Changelog archive format invalid.');
 // If Git state was lost after the changelog queue was consumed, the original
 // release entry also provides an idempotency check.
 if(arr.some(e=>e.source===source)||releases.some(r=>r.entries.some(e=>e?.source===source)))return {changed:false,entries:arr};
 return {changed:true,entries:[...arr,{category:'Kings Milestones',source,text:'Kings Logistics reached '+entry.threshold.toLocaleString('en-US')+(entry.cohort==='community'?' Discord community members (excluding bots).':' confirmed Kings Drivers.'),addedAt:entry.publishedAt}]};
}
function queuePublished(state){
 const entry=state.reached.at(-1),raw=fs.existsSync(QUEUE)?read(QUEUE):undefined;
 const historyFile=path.join(__dirname,'data','changelog-history.json');
 const history=fs.existsSync(historyFile)?read(historyFile):undefined;
 const q=projectChangelogQueue(raw,entry,history);
 if(q.changed)write(QUEUE,q.entries);
}
function requiresDelivery(state,claim){
 validateState(state);
 if(!state.pending)return false;
 if(state.pending.claim!==claim)throw Error('Prior pending claim requires independent readback; no POST.');
 return true;
}
async function prepareObservation(state,snapshot,claim,verifyDestinationForClaim){
 const next=state.version!==3?initialize(state,snapshot):transition(state,snapshot,claim);
 // A new claim needs a verified destination before it can become durable.
 // A no-event observation never needs webhook or channel metadata.
 if(next.pending)await verifyDestinationForClaim();
 return next;
}
async function main(){
 const token=process.env.DISCORD_BOT_TOKEN,newsRole=process.env.NEWS_NOTIFICATIONS_ROLE_ID;
 const claim=process.env.GITHUB_RUN_ID+':'+process.env.GITHUB_RUN_ATTEMPT;
 const mode=process.env.KINGS_MILESTONE_MODE;
 if(!['prepare','deliver'].includes(mode)||!/^\d+:\d+$/.test(claim))throw Error('Milestone run mode or identity unverified.');
 let state=read(FILE);
 // A persisted no-event baseline is already fully verified by prepare. Do not
 // repeat any Discord GET, identity lookup or webhook request in this phase.
 if(mode==='deliver'&&!requiresDelivery(state,claim)){console.log('No announcement due.');return;}
 const get=makeGet(token);
 const verifyLive=async()=>{
  const scope=await readScope(token),at=new Date().toISOString();
  const actual=scope.current.filter(m=>scope.register.records.has(m.user.id)).length;
  return project({roles:scope.roles,members:scope.members,at,summary:{version:4,source:'discord-kings-driver-role',loaRetired:true,currentDrivers:scope.current.length,trialOnly:scope.trials.length,registeredKingsDates:actual,unregisteredDrivers:scope.current.length-actual,updatedAt:at}});
 };
 if(mode==='prepare'){
  if(state.version===3&&validateState(state).pending){
   // Previous run was interrupted or receipt ambiguous. GET-only recovery,
   // never another POST even if no message was found.
   const dest=await destination({get,webhookUrl:process.env.MILESTONE_DISCORD_WEBHOOK_URL});
   state=await recover(state,{get,...dest,newsRole});queuePublished(state);
   write(FILE,state);
  }
  const snapshot=await observe({get,summary:read(DRIVER)});
  const first=state.version!==3;
  state=await prepareObservation(state,snapshot,claim,()=>destination({get,webhookUrl:process.env.MILESTONE_DISCORD_WEBHOOK_URL}));
  const previous=read(FILE);
  const changed=first||state.pending||previous.version!==3||['community','drivers','trials','bots','boosterMembers'].some(k=>previous.snapshot[k]!==state.snapshot[k])||Date.parse(state.snapshot.at)-Date.parse(previous.snapshot.at)>=20*60000;
  if(changed)write(FILE,state);
  console.log('Discord milestones: '+JSON.stringify(snapshot)+'; '+(first?'baseline initialized, no retroactive posts':state.pending?'one durable claim prepared':'no milestone due')+'.');
 }else{
  const dest=await destination({get,webhookUrl:process.env.MILESTONE_DISCORD_WEBHOOK_URL});
  state=await deliver(state,{get,dest,newsRole,claim,verifyLive});queuePublished(state);write(FILE,state);
  console.log('Discord milestone publication exact readback verified.');
 }
}
if(require.main===module)main().catch(e=>{console.error('Discord milestone check failed: '+(e.message||'unknown failure').replace(/https?:\/\/\S+/g,'[redacted]'));process.exitCode=1;});
module.exports={project,observe,payload,isExact,recover,deliver,destination,projectChangelogQueue,requiresDelivery,prepareObservation};
