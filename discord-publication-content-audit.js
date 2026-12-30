'use strict';
// Kings independent read-only verification of ACTUAL Discord publications.
// Never log bodies, author/member IDs, private channel metadata or webhook URLs.
// The check does not publish, repair, delete, or alter private state.
const fs=require('node:fs');
const path=require('node:path');
const {validateSeries,membershipChangeField,milestoneField,milestoneFieldFromObservation}=require('./official-membership-statistics');
const {readLiveBundleFromGit,readLocalLiveBundle,retryLiveReadback}=require('./live-publication-audit-source');
const ROOT=__dirname;
const API='https://discord.com/api/v10';
const BOT=process.env.DISCORD_BOT_TOKEN||'';
const GUILD=process.env.DISCORD_GUILD_ID||'1114967437788577792';
const ID=/^\d{17,22}$/;
const OUTAGE=[
 {key:'live-tracker-outage',state:'live-tracker-snapshot.json',field:'discordMessageId',env:'DISCORD_WEBHOOK_URL',title:'👑 Kings Live Tracker — Live Data Unavailable'},
 {key:'statistics-outage',state:'statistics.json',field:'messageId',env:'STATS_DISCORD_WEBHOOK_URL',title:'👑 Kings Statistics — Live Data Unavailable'},
 {key:'central-overview-outage',state:'central-overview.json',field:'messageId',env:'CENTRAL_OVERVIEW_WEBHOOK_URL',title:'👑 Kings Central Overview — Live Data Unavailable'}
];
const STAFF_CHANNEL='1551675877178474526';
const CONVOY_CHANNEL='1550619865805754378';
const STAFF_TITLE='Kings Staff Leadership — Live Role Overview';
// kings-branding replaces 👑 with the Kings custom logo in actual message text.
const MONITOR_MARKER='Kings Systems — Live Monitor';
const CONVOY_MARKER='Kings Logistics | Convoy Overview';
 // Proven existing fixed targets from successful Kings production writers:
 // system-monitoring run 46812709648 / convoy-checker run 44948817547.
 // Both originals are older than the latest 100 channel messages; look them up
 // directly by ID, and inspect recent history separately for duplicates.
 const MONITOR_FIXED_MESSAGE_ID='1576078548131913839';
 // The verifier and publisher must use the same explicitly configured override.
 function configuredMonitorMessageId(env=process.env){
   return String(env.SYSTEM_MONITOR_MESSAGE_ID||MONITOR_FIXED_MESSAGE_ID).trim();
 }
 const CONVOY_FIXED_MESSAGE_ID='1550990101838954508';

function read(file){
 try{return JSON.parse(fs.readFileSync(path.join(ROOT,'data',file),'utf8'));}
 catch{return null;}
}
function validId(id){return ID.test(String(id||''));}
function ageOk(value,minutes,now=Date.now()){
 const at=Date.parse(value||'');
 return Number.isFinite(at)&&at<=now+300000&&now-at>=0&&now-at<=minutes*60000;
}
function sourceIsFresh(now=Date.now()){
 const snap=read('live-tracker-snapshot.json');
 // Only a verified current global snapshot is evidence of "live".
 return ageOk(snap?.updatedAt,20,now)&&
   Number.isSafeInteger(snap?.online)&&snap.online>=0;
}
function webhookUrl(raw,messageId){
 if(!validId(messageId)||!raw)return null;
 try{
   const u=new URL(raw);
   if(u.protocol!=='https:'||!['discord.com','discordapp.com'].includes(u.hostname)||u.port)return null;
   if(!/^\/api(?:\/v(?:9|10))?\/webhooks\/\d{15,22}\/[A-Za-z0-9._-]+\/?$/.test(u.pathname))return null;
   return u.origin+u.pathname.replace(/\/$/,'')+'/messages/'+String(messageId);
 }catch{return null;}
}
function webhookIdentity(raw){
 if(!raw)return null;
 try{
   const u=new URL(raw);
   if(u.protocol!=='https:'||!['discord.com','discordapp.com'].includes(u.hostname)||u.port)return null;
   const match=u.pathname.match(/^\/api(?:\/v(?:9|10))?\/webhooks\/(\d{15,22})\/[A-Za-z0-9._-]+\/?$/);
   return match?.[1]||null;
 }catch{return null;}
}
async function getJson(url,headers={}) {
 const response=await fetch(url,{
   method:'GET',headers:{Accept:'application/json',...headers},
   signal:AbortSignal.timeout(12000)
 });
 if(!response.ok)throw new Error('discord-read-unavailable');
 const result=await response.json();
 if(!result||typeof result!=='object')throw new Error('discord-response-invalid');
 return result;
}
function botHeaders(){return {Authorization:'Bot '+BOT,'User-Agent':'Kings Content Audit/1.0'};}
function result(key,status,reason){return {key,status,reason};}
function verifyOutage(message,title) {
 if(!Array.isArray(message?.embeds)||message.embeds.length===0)return 'missing-embed';
 const embed=message.embeds[0];
 if(String(embed?.title||'')!==title)return 'expected-outage-title-missing';
 const field=Array.isArray(embed.fields)?embed.fields.find(f=>f.name==='Current online count'):null;
 if(!field||!String(field.value||'').includes('Unavailable — not zero'))
   return 'outage-online-unavailable-field-missing';
 const desc=String(embed.description||'');
 if(!desc.includes('temporarily unavailable')||!/(?:No one is|not) being marked online or offline/i.test(desc))
   return 'outage-explanation-missing';
 return null;
}
function verifyNormal(message,title) {
 if(!Array.isArray(message?.embeds)||!message.embeds.length)return 'missing-embed';
 // A just-recovered live sample must NOT still show a synthetic outage notice.
 if(String(message.embeds[0]?.title||'')===title)return 'outage-still-shown-after-fresh-snapshot';
 return null;
}
// Modern official map-free feed is a real fallback, not the legacy outage
// banner. Validate one fresh aggregate generation and three-display proof
// before accepting the visible Discord embeds as source-backed.
const LIVE_DISPLAYS=Object.freeze(['Live Tracker','Advanced Statistics','Central Overview']);
function trustedOfficialFallback(official,delivery,now=Date.now()){
 if(!official||official.version!==1||
    official.source!=='truckersmp-official-v2'||
    official.sourceMode!=='map-independent'||official.kingsOnline!==null||
    !ageOk(official.updatedAt,20,now)||
    !Number.isSafeInteger(official.vtcMemberCount)||
    official.vtcMemberCount<0||official.vtcMemberCount>20000||
    !delivery||delivery.version!==1||
    delivery.mode!=='fallback-delivered'||
    !['official-vtc-and-servers','official-vtc-only'].includes(delivery.source)||
    delivery.livePlayerCountsAvailable!==false||
    delivery.allDisplaysVerified!==true||!ageOk(delivery.checkedAt,20,now)||
    !Array.isArray(delivery.displaysVerified)||
    delivery.displaysVerified.length!==LIVE_DISPLAYS.length||
    new Set(delivery.displaysVerified).size!==LIVE_DISPLAYS.length||
    !LIVE_DISPLAYS.every(name=>delivery.displaysVerified.includes(name))||
    delivery.currentSourceAt!==official.updatedAt||
    Date.parse(delivery.checkedAt)<Date.parse(official.updatedAt)||
    Date.parse(delivery.checkedAt)-Date.parse(official.updatedAt)>120000)
   return null;
 const nums=['allTruckersMpPlayers','ets2AllPlayers',
   'atsAllPlayers','activeTruckersMpServers'];
 if(delivery.source==='official-vtc-and-servers'){
   if(nums.some(key=>!Number.isSafeInteger(official[key])||
      official[key]<0||official[key]>1000000)||
      official.allTruckersMpPlayers!==
       official.ets2AllPlayers+official.atsAllPlayers)return null;
 }else if(nums.some(key=>official[key]!==null))return null;
 return official;
}
function trustedVerifiedMap(delivery,tracker,statistics,now=Date.now()){
 return !!(delivery?.version===1&&delivery.mode==='verified-live'&&
   delivery.source==='verified-map'&&delivery.allDisplaysVerified===true&&
   delivery.livePlayerCountsAvailable===true&&
   Array.isArray(delivery.displaysVerified)&&
   delivery.displaysVerified.length===LIVE_DISPLAYS.length&&
   new Set(delivery.displaysVerified).size===LIVE_DISPLAYS.length&&
   LIVE_DISPLAYS.every(x=>delivery.displaysVerified.includes(x))&&
   ageOk(delivery.checkedAt,20,now)&&ageOk(tracker?.updatedAt,20,now)&&
   Number.isSafeInteger(tracker?.online)&&tracker.online>=0&&
   Number.isSafeInteger(tracker?.members)&&tracker.members>=tracker.online&&
   statistics?.sourceSnapshotAt===tracker.updatedAt&&
   delivery.sourceSnapshotAt===tracker.updatedAt&&delivery.currentSourceAt===tracker.updatedAt&&
   Date.parse(delivery.checkedAt)>=Date.parse(tracker.updatedAt));
}
function verifiedObservedMapDisplay(delivery,official,now=Date.now()){
 const evidence=delivery?.observedMapDisplay;
 if(!evidence||evidence.status!=='observed-only'||evidence.complete!==false||
    !Number.isSafeInteger(evidence.displayedLinks)||evidence.displayedLinks<0||
    evidence.displayedLinks>official.vtcMemberCount||
    !ageOk(evidence.observedAt,20,now)||
    Date.parse(evidence.observedAt)<Date.parse(official.updatedAt)||
    Date.parse(evidence.observedAt)>Date.parse(delivery.checkedAt))return null;
 return evidence;
}
function verifyOfficialFallback(message,label,official,delivery=null,now=Date.now(),milestoneState=undefined){
 const observed=label==='Live Tracker'&&delivery?.observedMapDisplay!=null;
 const observation=observed?verifiedObservedMapDisplay(delivery,official,now):null;
 if(observed&&!observation)return 'observed-map-proof-unverified';
 const embeds=Array.isArray(message?.embeds)?message.embeds:[];
 const embed=embeds[0];
 if(!embed||!String(embed.title||'').endsWith(observed?'Kings Live Tracker — Observed Drivers':'Kings '+label+' — Official Data'))
   return 'official-title-missing';
 const description=String(embed.description||'');
 if(observed){
   if(embeds.length>10||!description.includes('Fresh TruckersMP map observations from <t:'+Math.floor(Date.parse(observation.observedAt)/1000)+':R>')||
      !description.includes('Only roster-matched players actually returned by the map')||
      !description.includes('The complete Kings online count is unavailable; unlisted members are not considered offline.')||
      !description.includes('Statistics remain unchanged until full coverage is verified.'))
     return 'observed-map-source-limits-missing';
   if(!String(embed.footer?.text||'').includes('Map observations only — not a complete online census.'))
     return 'observed-map-source-limits-missing';
   if(embeds.slice(1).some(e=>!String(e.title||'').endsWith(' observed')||!e.description||
      (Array.isArray(e.fields)&&e.fields.length)))return 'observed-map-link-layout-mismatch';
   const text=[String(message.content||''),...embeds.slice(1).map(e=>String(e.description||''))].join('\n');
   const links=[...text.matchAll(/\]\(https:\/\/map\.truckersmp\.com\/\?follow=(\d+)\)/g)].map(m=>m[1]);
   if(links.length!==observation.displayedLinks||new Set(links).size!==links.length||
      (observation.displayedLinks===0&&!description.includes('This is not a verified zero-online result.'))||
      (observation.displayedLinks>0&&description.includes('not a verified zero-online result.')))
     return 'observed-map-link-count-mismatch';
 }else{
   if(embeds.length!==1||String(message.content||'')!=='')
     return 'official-fallback-layout-mismatch';
   if(!description.includes('Map-independent Tracker active.')||
      !description.includes('No live-map connection is required.')||
      !description.includes('Individual Kings Drivers online and live locations cannot be measured'))
     return 'official-source-limits-missing';
 }
 const fields=Array.isArray(embed.fields)?embed.fields:[];
 const unique=new Set(fields.map(row=>row?.name));
 if(unique.size!==fields.length)return 'official-fields-duplicate';
 const find=name=>fields.find(row=>row?.name===name);
 const online=find('Kings Drivers currently online');
 if(online?.value!=='**Unavailable — not zero**'||
    find('Current online count'))return 'official-kings-online-unavailable-missing';
 const stamp=Math.floor(Date.parse(official.updatedAt)/1000);
 if(!String(find('Official Tracker data refreshed')?.value||'').includes('<t:'+stamp+':F>'))
   return 'official-observation-timestamp-mismatch';
 const member=String(find('Kings VTC membership (official TruckersMP)')?.value||'');
 if(!member.startsWith('**'+official.vtcMemberCount+' registered VTC members**')||
    !member.includes('<t:'+stamp+':R>'))
   return 'official-vtc-membership-mismatch';
 const total=find('ALL TruckersMP players online (not Kings Drivers)');
 if(official.allTruckersMpPlayers===null){
   if(total)return 'unverified-global-online-number-present';
 }else{
   const expected='**'+official.allTruckersMpPlayers+' players** across '+
     official.activeTruckersMpServers+' online servers (ETS2: **'+
     official.ets2AllPlayers+'** · ATS: **'+official.atsAllPlayers+'**)';
   if(!String(total?.value||'').startsWith(expected)||
      !String(total?.value||'').includes('<t:'+stamp+':R>'))
      return 'official-global-population-mismatch';
 }
 if(!observed&&!String(embed?.footer?.text||'').includes(
   'Kings player presence unavailable without verified player data'))
   return 'official-fallback-qualification-missing';
 // When official membership history is present, independently verify its
 // latest observation against the source generation and the actual Statistics
 // fields. Never treat missing online history as current or complete.
 if(label==='Advanced Statistics'){
   let series;
   try{series=validateSeries(official.membershipObservations);}catch{return 'official-membership-history-unverified';}
   const last=series.days.at(-1);
   if(last.lastAt!==official.updatedAt||last.lastCount!==official.vtcMemberCount)
     return 'official-membership-history-unverified';
   let milestone;
   try{milestone=Object.hasOwn(official,'statisticsMilestoneObservation')?
     milestoneFieldFromObservation(official.statisticsMilestoneObservation,official.updatedAt):
     milestoneField(official.vtcMemberCount,official.updatedAt,milestoneState);}
   catch{return 'official-milestone-projection-unverified';}
   for(const expected of [membershipChangeField(series),milestone]){
     if(find(expected.name)?.value!==expected.value)return 'official-membership-statistics-mismatch';
   }
 }
 return null;
}

// A verified map generation in repository state must ALSO be the generation
// actually shown in Discord. Previously checking only for the absence of the
// old outage banner would accept stale official-mode embeds as full live.
function verifyVerifiedMapPublication(message,label,tracker){
 const embeds=message?.embeds;
 if(!Array.isArray(embeds)||!embeds.length||embeds.length>10)
   return 'verified-map-embeds-missing';
 if(!tracker||!Number.isSafeInteger(tracker.members)||
    !Number.isSafeInteger(tracker.online)||
    !Number.isSafeInteger(tracker.ets2Online)||
    !Number.isSafeInteger(tracker.atsOnline)||
    tracker.members<0||tracker.online<0||tracker.members<tracker.online||
    tracker.ets2Online<0||tracker.atsOnline<0||
    tracker.ets2Online+tracker.atsOnline!==tracker.online)
   return 'verified-map-counts-invalid';
 const timestamp=Math.floor(Date.parse(tracker.updatedAt||'')/1000);
 if(!Number.isSafeInteger(timestamp)||timestamp<=0)
   return 'verified-map-timestamp-invalid';
 const e=embeds[0];
 const fields=Array.isArray(e?.fields)?e.fields:[];
 if(new Set(fields.map(x=>x?.name)).size!==fields.length)
   return 'verified-map-fields-duplicate';
 const value=name=>String(fields.find(x=>x?.name===name)?.value||'');
 const ets='ETS2: **'+tracker.ets2Online+'**';
 const ats='ATS: **'+tracker.atsOnline+'**';
 if(label==='Live Tracker'){
   if(e?.title!=='Live TruckersMP VTC Members Online')
     return 'verified-map-tracker-title-mismatch';
   const desc=String(e.description||'');
   const presence=tracker.online===0?
     '**No Kings Logistics members are currently online on TruckersMP.**':
     '**'+tracker.online+' Kings member'+(tracker.online===1?'':'s')+
     ' currently online**';
   if(!desc.includes(presence)||!desc.includes(ets)||
      !desc.includes(ats))
     return 'verified-map-tracker-online-mismatch';
   const published=desc.match(/Last updated <t:(\d+):R>/);
   if(!published||Math.abs(Number(published[1])-timestamp)>300)
     return 'verified-map-tracker-time-mismatch';
   return null;
 }
 if(embeds.length!==1)return 'verified-map-embed-count-mismatch';
 if(label==='Advanced Statistics'){
   if(!String(e?.title||'').endsWith('Kings Logistics Statistics'))
     return 'verified-map-statistics-title-mismatch';
   if(!value('Members').startsWith('**'+tracker.members+' TruckersMP Members**')||
      !value('Current Activity').startsWith('**'+tracker.online+' Currently Online**')||
      !value('Current Activity').includes(ets)||
      !value('Current Activity').includes(ats))
     return 'verified-map-statistics-counts-mismatch';
   if(!value('Next Milestone').includes('Last updated <t:'+timestamp+':R>'))
     return 'verified-map-statistics-time-mismatch';
   return null;
 }
 if(label==='Central Overview'){
   if(!String(e?.title||'').endsWith('Kings Logistics Overview'))
     return 'verified-map-central-title-mismatch';
   if(!value('Members').startsWith('**'+tracker.members+' TruckersMP Members**')||
      !value('Current Activity').startsWith('**'+tracker.online+' Kings Members Online**')||
      !value('Current Activity').includes(ets)||
      !value('Current Activity').includes(ats))
     return 'verified-map-central-counts-mismatch';
   if(!value('Live Data').includes('Last updated <t:'+timestamp+':R>'))
     return 'verified-map-central-time-mismatch';
   return null;
 }
 return 'verified-map-display-unknown';
}

function verifyStaff(message,state,summary,botId,now=Date.now()){
 if(!validId(state?.channelId)||state.channelId!==STAFF_CHANNEL||
    !validId(state?.messageId)||message?.id!==state.messageId)return 'staff-message-identity-mismatch';
 if(String(message?.channel_id||'')!==STAFF_CHANNEL||
    String(message?.author?.id||'')!==String(botId))return 'staff-message-owner-mismatch';
 if(!ageOk(state?.updatedAt,150,now))return 'staff-source-not-recent';
 if(!Array.isArray(message.embeds)||!message.embeds.some(x=>String(x.title||'').includes(STAFF_TITLE)))
   return 'staff-title-missing';
 const embed=message.embeds.find(x=>String(x.title||'').includes(STAFF_TITLE));
 if(!String(embed.description||'').includes('hierarchy roles only')||
    !String(embed.description||'').includes('does NOT prove an HR-approved Staff appointment'))
   return 'staff-source-qualification-missing';
 // Current publishers describe the hierarchy explicitly. Continue to accept
 // exactly one older qualified count label for already published fixed cards.
 const counts=Array.isArray(embed.fields)?embed.fields.filter(x=>
   ['Total unique Staff hierarchy members','Total unique Staff members'].includes(x.name)):[];
 if(counts.length!==1)return 'staff-role-count-mismatch';
 const count=counts[0];
 const approval=embed.fields?.find(x=>x.name==='Staff appointment / HR authorization');
 if(!Number.isSafeInteger(state.totalStaff)||String(count?.value||'')!=='**'+state.totalStaff+'**')
   return 'staff-role-count-mismatch';
 if(!String(approval?.value||'').includes('Not verified'))
   return 'staff-unverified-appointments-not-marked';
 if(summary&&Number.isSafeInteger(summary.currentStaff)&&ageOk(summary.updatedAt,150,now)&&
   summary.currentStaff!==state.totalStaff)return 'staff-aggregate-source-disagrees';
 return null;
}
function verifyNews(message,state,expectedWebhook){
 if(!state||!validId(state.discordMessageId)||!validId(state.discordChannelId)||
   !expectedWebhook)return 'news-config-or-evidence-missing';
 if(String(message?.id||'')!==String(state.discordMessageId)||
    String(message?.channel_id||'')!==String(state.discordChannelId)||
    String(message?.webhook_id||'')!==String(expectedWebhook))return 'news-message-or-publisher-mismatch';
 if(!Array.isArray(message.embeds)||!message.embeds.some(e=>
    String(e.url||'')===String(state.url||'')&&
    String(e.title||'')===String(state.title||'').slice(0,256)))
    return 'news-current-article-contract-mismatch';
 return null;
}
function verifyMonitor(messages,botId,now=Date.now(),expectedId=null){
 if(!Array.isArray(messages))return 'monitor-history-unavailable';
 const matching=messages.filter(m=>String(m?.author?.id||'')===String(botId)&&
   /^(?:👑|<a?:Kings_Logistics_Logo:\d+>) \*\*Kings Systems — Live Monitor\*\*$/.test(String(m?.content||'').split(/\r?\n/,1)[0]));
 if(matching.length!==1)return matching.length?'monitor-duplicate-visible':'monitor-message-missing';
 const m=matching[0],content=String(m.content||'');
 if(expectedId!==null&&String(m.id||'')!==String(expectedId))return 'monitor-fixed-message-identity-mismatch';
 if(!content.includes('**Overall Status:**')||!content.includes('**Production Readiness:**')||
    !content.includes('**Automation Coverage:**'))return 'monitor-health-fields-missing';
 const match=content.match(/\*\*Last Check:\*\*\s*<t:(\d+):F>/);
 const checkedAt=match?Number(match[1])*1000:NaN;
 if(!Number.isFinite(checkedAt)||checkedAt>now||now-checkedAt>150*60000)
   return 'monitor-check-timestamp-stale';
 return null;
}
function verifyConvoyOverview(messages,botId,now=Date.now()){
 if(!Array.isArray(messages))return 'convoy-history-unavailable';
 const matches=messages.filter(m=>String(m?.author?.id||'')===String(botId)&&
   String(m?.content||'').includes(CONVOY_MARKER));
 if(matches.length!==1)return matches.length?'convoy-overview-duplicate-visible':'convoy-overview-missing';
 const content=String(matches[0].content||'');
 const time=content.match(/^(Latest )?Kings Convoy Center snapshot\s*<t:(\d+):R>$/m);
 const stamp=time?Number(time[2])*1000:NaN;
 if(!Number.isSafeInteger(stamp)||!Number.isFinite(new Date(stamp).getTime())||
    !ageOk(new Date(stamp).toISOString(),180,now))
   return 'convoy-overview-source-stale';
 // Current overview renamed the heading and explicitly marks source claims
 // rather than approvals. Retain the old layout check for older evidence.
 if(time[1]){
   if(!content.includes('Convoy Planning')||!content.includes('System Overview'))
     return 'convoy-overview-contract-missing';
 }else{
   if(!content.includes('## Planning — UTC claims only')||!content.includes('## System Overview')||
      (!content.includes('(not free slots).')&&!content.includes('Remaining headroom UNVERIFIED; review required.')))
     return 'convoy-overview-contract-missing';
 }
 return null;
}
async function ownedFixedAndRecent(channelId,messageId,headers){
 if(!validId(channelId)||!validId(messageId))throw Error('invalid fixed target configuration');
 const [fixed,recent]=await Promise.all([
   getJson(API+'/channels/'+channelId+'/messages/'+messageId,headers),
   getJson(API+'/channels/'+channelId+'/messages?limit=100',headers)
 ]);
 if(!Array.isArray(recent)||String(fixed?.id||'')!==String(messageId))
   throw Error('message query has no trusted fixed-message evidence');
 // The fixed message may be in the recent page; count it only once.
 return [fixed,...recent.filter(m=>String(m?.id||'')!==String(fixed.id))];
}
function findUnique(channels,name){
 const norm=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]/g,'');
 const selected=channels.filter(x=>[0,5].includes(Number(x?.type))&&norm(x?.name)===norm(name));
 return selected.length===1?selected[0].id:null;
}
async function inspectKey(key,fn){
 try{const issue=await fn();return result(key,issue?'UNVERIFIED':'VERIFIED',issue||'live-discord-contract-matches');}
 catch{return result(key,'UNVERIFIED','discord-get-failed');}
}
async function inspectLiveBundle(bundle,{now=Date.now(),readMessage}={}){
 const reports=[];
 const {delivery,official,tracker,statistics,overview,milestones}=bundle||{};
 const fallback=trustedOfficialFallback(official,delivery,now);
 const fullMap=trustedVerifiedMap(delivery,tracker,statistics,now)&&overview?.sourceSnapshotAt===tracker.updatedAt;
 const states={'live-tracker-snapshot.json':tracker,'statistics.json':statistics,'central-overview.json':overview};
 for(const cfg of OUTAGE){
   reports.push(await inspectKey(cfg.key,async()=>{
     const state=states[cfg.state];
     const url=webhookUrl(process.env[cfg.env],state?.[cfg.field]);
     if(!readMessage&&!url)return 'webhook-or-stored-message-missing';
     if(!validId(state?.[cfg.field]))return 'webhook-or-stored-message-missing';
     const message=readMessage?await readMessage(cfg,state):await getJson(url);
     if(String(message?.id||'')!==String(state[cfg.field]))return 'fixed-message-id-mismatch';
     const label=cfg.key==='statistics-outage'?'Advanced Statistics':cfg.key==='central-overview-outage'?'Central Overview':'Live Tracker';
     if(fullMap)return verifyVerifiedMapPublication(message,label,tracker);
     if(fallback)return verifyOfficialFallback(message,label,fallback,delivery,now,milestones??null);
     if(['fallback-delivered','verified-live'].includes(delivery?.mode)||(!delivery&&bundle?.revision))
       return 'current-live-source-proof-unverified';
     if(delivery?.mode==='fallback-incomplete')return 'live-delivery-incomplete';
     return verifyOutage(message,cfg.title);
   }));
 }
 return reports;
}
async function main(){
 if(!BOT)throw Error('Discord Bot token unavailable');
 const now=Date.now(),readOnly=botHeaders();
 // A push-triggered verifier can start from an old code commit while the
 // ongoing Live Systems producer persists newer generations. Only refresh
 // the aggregate data from one current main tree, not the running scripts.
 const freshMain=process.env.KINGS_PUBLICATION_AUDIT_FRESH_MAIN==='true';
 const liveReports=await retryLiveReadback({
   load:()=>freshMain?readLiveBundleFromGit():readLocalLiveBundle(read),
   inspect:bundle=>inspectLiveBundle(bundle),
   maxAttempts:freshMain?3:1
 });
 const reports=liveReports||OUTAGE.map(cfg=>result(cfg.key,'UNVERIFIED','current-main-source-unavailable'));
 const id=await getJson(API+'/users/@me',readOnly).then(x=>x?.id);
 if(!validId(id))throw Error('Discord Bot identity unavailable');
 reports.push(await inspectKey('staff-live-role-overview',async()=>{
   const state=read('staff-leadership-live-overview.json');
   if(!state||!validId(state.messageId))return 'staff-stored-message-missing';
   const message=await getJson(API+'/channels/'+STAFF_CHANNEL+'/messages/'+state.messageId,readOnly);
   return verifyStaff(message,state,read('staff-discord-updates-summary.json'),id,now);
 }));
 reports.push(await inspectKey('latest-news-publication',async()=>{
   const state=read('news-publication-state.json');
   if(!validId(state?.discordMessageId)||!validId(state?.discordChannelId))
     return 'news-publication-evidence-missing';
   const webhook=webhookIdentity(process.env.NEWS_DISCORD_WEBHOOK_URL);
   if(!webhook)return 'news-publisher-config-missing';
   const message=await getJson(API+'/channels/'+state.discordChannelId+'/messages/'+state.discordMessageId,readOnly);
   return verifyNews(message,state,webhook);
 }));
 const channels=await getJson(API+'/guilds/'+GUILD+'/channels',readOnly);
 const monitorId=Array.isArray(channels)?findUnique(channels,'system-monitor'):null;
 reports.push(await inspectKey('system-monitor-content',async()=>{
   if(!monitorId)return 'monitor-destination-missing';
   const target=configuredMonitorMessageId();
   if(!/^\d{17,20}$/.test(target))return 'monitor-target-id-invalid';
   const messages=await ownedFixedAndRecent(monitorId,target,readOnly);
   return verifyMonitor(messages,id,now,target);
 }));
 reports.push(await inspectKey('convoy-overview-content',async()=>{
   const messages=await ownedFixedAndRecent(CONVOY_CHANNEL,CONVOY_FIXED_MESSAGE_ID,readOnly);
   return verifyConvoyOverview(messages,id,now);
 }));
 for(const row of reports){
   console.log('[Kings Publication Content] '+row.key+': '+row.status+' ('+row.reason+')');
 }
 const total=reports.length,verified=reports.filter(x=>x.status==='VERIFIED').length;
 console.log('Kings direct content contracts verified: '+verified+'/'+total);
 console.log('Only selected existing publications are checked: no assertion about all historic/event-driven posts or their policies.');
 if(verified!==total)throw Error('Some Kings publication content contracts are UNVERIFIED; review recorded reason categories');
}
if(require.main===module)main().catch(()=>{
 console.error('Kings read-only publication content audit incomplete; no Discord writes attempted.');
 process.exitCode=1;
});
module.exports={inspectLiveBundle,OUTAGE,validId,ageOk,sourceIsFresh,webhookUrl,webhookIdentity,verifyOutage,verifyNormal,trustedOfficialFallback,trustedVerifiedMap,verifiedObservedMapDisplay,verifyOfficialFallback,verifyVerifiedMapPublication,verifyStaff,verifyNews,verifyMonitor,verifyConvoyOverview,findUnique,ownedFixedAndRecent,configuredMonitorMessageId,MONITOR_FIXED_MESSAGE_ID,CONVOY_FIXED_MESSAGE_ID};
