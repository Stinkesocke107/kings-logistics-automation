'use strict';
const fs = require('fs');
const path = require('path');
const {currentStaffRoleSnapshot,currentStaffOrganizationSnapshot}=require('./kings-staff-role-source');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {staffReviewWorklist,renderStaffWorklist,renderResponsibilityRouting}=require('./kings-staff-responsibility-source');
const {reviewStaffAccess,renderStaffAccessReview,unavailable}=require('./kings-staff-access-review');
const {confirmedChannelTarget,normalizeChannelName,resolveChannelReference}=require('./kings-discord-channel-source');
const {activeDiscordStaffSummary,staffStatisticsObservation}=require('./kings-staff-statistics-source');
const {monthlyAwardsReview}=require('./kings-monthly-awards-review');
const {previousClosedUtcMonth}=require('./kings-non-event-contracts');
const {lengthOf,MAX_EMBED}=require('./kings-leadership-embed-budget');
const API = 'https://discord.com/api/v10';
const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const NAME = process.env.STAFF_LEADERSHIP_CHANNEL_NAME || 'staff-leadership';
const STATE = path.join(__dirname, 'data', 'staff-leadership-live-overview.json');
function readAggregate(file){
  // Read only the existing aggregates; never decrypt or publish personnel records.
  try{return JSON.parse(fs.readFileSync(path.join(__dirname,'data',file),'utf8'));}catch{return null;}
}
function readStaffChangeSummary(){return readAggregate('staff-discord-updates-summary.json');}
const MARKER = 'Kings Staff Leadership — Live Role Overview';
async function discord(route, method='GET', body) {
  if (!TOKEN) throw Error('DISCORD_BOT_TOKEN is missing');
  // This is an UPDATE-ONLY dashboard. A bot must never silently replace a
  // missing stored message with another post or modify Staff roles/members.
  if (!['GET','PATCH'].includes(method)) throw Error('Staff role dashboard method blocked');
  if(method==='PATCH' && !/^\/channels\/\d{17,20}\/messages\/\d{17,20}$/.test(route))
    throw Error('Staff role dashboard write outside fixed message blocked');
  const options={method,headers:{Authorization:'Bot '+TOKEN,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined};
  for(let attempt=1;attempt<=3;attempt++){
    let response,result;
    try{
      response=await fetch(API+route,{...options,signal:AbortSignal.timeout(20000)});
      result=await response.text();
    }catch{throw Error('Discord request transport failed (body and path withheld)');}
    // An explicit HTTP 429 proves the request was rejected. In particular,
    // never replay an ambiguous PATCH failure, and never retry before the
    // server's requested delay; large waits are left to normal recovery.
    if(response.status===429&&attempt<3){
      const raw=response.headers.get('retry-after');
      let retry=raw===null?NaN:Number(raw);
      if(!Number.isFinite(retry)){
        try{retry=Number(JSON.parse(result).retry_after);}catch{}
      }
      if(!Number.isFinite(retry)||retry<0)retry=attempt*2;
      if(retry>30)throw Error('Discord API HTTP 429 (retry delay exceeds bounded recovery; body and path withheld)');
      console.warn('Staff overview Discord rate limited; bounded retry '+attempt+'/2.');
      await new Promise(resolve=>setTimeout(resolve,Math.max(100,Math.ceil(retry*1000))));
      continue;
    }
    if(!response.ok)throw Error('Discord API HTTP '+response.status+' (body and path withheld)');
    if(!result)return null;
    try{return JSON.parse(result);}
    catch{throw Error('Discord API returned invalid JSON (body withheld)');}
  }
  throw Error('Discord API HTTP 429 (body and path withheld)');
}
async function allMembers() {
  return readCompleteGuildMembers(discord,GUILD);
}
async function channel(channels) {
  if(!channels)channels=await discord('/guilds/'+GUILD+'/channels');
  const target=confirmedChannelTarget('staff-leadership');
  if(normalizeChannelName(NAME)!==normalizeChannelName(target.name))
    throw Error('Staff leadership channel configuration is not the confirmed target');
  const resolved=resolveChannelReference(target,channels,GUILD);
  if(resolved.status!=='resolved')throw Error('Confirmed Staff leadership channel unverified: '+resolved.reason);
  return resolved.channel;
}
// A single compact presentation of the existing read-only Staff sources.
// Missing or differently timed observations must stay explicitly unverified.
function compactPeriod(label,period){
  if(!period||period.status==='unavailable')return '**'+label+':** unavailable';
  const c=period.counts;
  return '**'+label+':** '+(period.status==='partial-observations'?'Partial':'Observed')+
    ' ('+period.observedDays+'d) · +'+c.joined+' / −'+c.left+
    ' · ↑'+c.promotions+' · moves '+c.positionChanges+' · review '+c.reviewRequired;
}
function renderStaffStatistics(summary,organization,nowMs){
  const binding=staffStatisticsObservation(summary,organization,nowMs);
  const stats=activeDiscordStaffSummary(summary,nowMs)?.statistics;
  if(!stats)return 'Unavailable — no fresh verified Discord role observations.';
  if(binding.status!=='matched')return 'Unavailable — current role snapshot differs from the statistics observation; awaiting the next verified sync.';
  return ['Observed joins / exits · promotions · position changes · review',
    compactPeriod('Today',stats.periods.today),
    compactPeriod('Last week',stats.periods.week),
    compactPeriod('Last month',stats.periods.month),
    'Source: <t:'+Math.floor(Date.parse(stats.lastObservedAt)/1000)+':R> UTC.'].join('\n');
}
function renderStaffTrial(trial,organization,nowMs){
  const role=organization.supplemental.find(r=>r.label==='Trial Staff');
  const at=Date.parse(trial?.updatedAt||'');
  const keys=['inProgress','settling','due','unverified','conflict'];
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  if(role?.status!=='verified'||trial?.version!==1||trial.mode!=='live'||
    trial.source!=='discord-staff-trial-role'||trial.roleStatus!=='verified'||
    !Number.isFinite(at)||at>nowMs||nowMs-at>45*60000||!count(trial.trialMembers)||
    role.count!==trial.trialMembers||keys.some(k=>!count(trial[k]))||
    keys.reduce((n,k)=>n+trial[k],0)!==trial.trialMembers||
    !count(trial.pending)||trial.pending>trial.trialMembers)
    return 'Unavailable — fresh matching Trial Staff evidence not verified.';
  const gate=trial.deliveryGate==='verified'?'HR delivery gate verified':'HR delivery requires review';
  return '**'+trial.trialMembers+'** Trial Staff · **'+trial.inProgress+'** in progress · **'+trial.due+'** due\n'+
    'Settling '+trial.settling+' · unverified '+trial.unverified+' · conflicts '+trial.conflict+
    ' · pending notices '+trial.pending+'\n'+gate+' · <t:'+Math.floor(at/1000)+':R>.';
}
function renderStaffAward(catalog,nowMs){
  if(!catalog)return 'Unavailable — award catalog not verified.';
  try{
    const review=monthlyAwardsReview(previousClosedUtcMonth(new Date(nowMs)),catalog);
    const staff=review.awards.find(row=>row.id==='staff-of-the-month');
    if(staff?.includesLeadership!==true)throw Error('Staff award scope unverified');
    return '**'+staff.name+'** · '+review.month+' UTC\nAll Leadership levels included. Human nomination, evidence review and CEO approval only.';
  }catch{return 'Unavailable — award catalog not verified.';}
}
function makeEmbed(members, roles, organization=currentStaffOrganizationSnapshot(members,roles), review=staffReviewWorklist(organization,null),accessReview=unavailable(),sources={},nowMs=null) {
  const snapshot=currentStaffRoleSnapshot(members,roles);
  nowMs=nowMs??Date.parse(snapshot.observedAt);
  const field=(name,value,inline=false)=>({name,value,inline});
  const counts=rows=>rows.map(r=>r.label+' **'+r.count+'**').join(' · ');
  const supplemental=organization.supplemental.map(r=>{
    const base=r.label+' '+(r.status==='verified'?'**'+r.count+'** (hierarchy overlap '+r.hierarchyOverlap+')':'**'+r.status+'**');
    if(r.label!=='External Staff'||r.status!=='verified')return base;
    return base+' · Media **'+r.media+'** · Event **'+r.event+'** (may overlap)'+
      (r.teamWithoutGeneral||r.generalWithoutTeam?' · Review team/general role mismatch '+(r.teamWithoutGeneral+r.generalWithoutTeam):'');
  }).join('\n');
  const embed={title:'👔 '+MARKER,
    description:'Current Discord Staff hierarchy roles only. A role does NOT prove an HR-approved Staff appointment. Role and department counts can overlap.',
    color:0x182DFF,
    fields:[
      field('Total unique Staff hierarchy members','**'+snapshot.uniqueStaffRoleHolders+'**',true),
      field('Position / department coverage','Positions **'+organization.staffWithConcretePosition+'/'+organization.hierarchyStaff+'** · Departments **'+organization.staffWithKnownDepartment+'/'+organization.hierarchyStaff+'**',true),
      field('Staff hierarchy',counts(snapshot.roleCounts)),
      ...(snapshot.hierarchyIdentityAdvisories.length?[field('Hierarchy identity review',snapshot.hierarchyIdentityAdvisories.map(row=>row.label+': '+row.additionalSameNameRoles+' additional same-name role(s), '+row.additionalRoleHolders+' human holder(s). Only confirmed IDs count.').join('\n'))]:[]),
      field('Department assignments (hierarchy Staff)',counts(organization.departmentCounts)),
      field('Additional Staff roles',supplemental),
      field('14-day Staff Trial',renderStaffTrial(sources.trial,organization,nowMs)),
      field('Staff statistics (UTC)',renderStaffStatistics(sources.statistics,organization,nowMs)),
      field('Staff review priorities',renderStaffWorklist(review)),
      field('Role and department access review',renderStaffAccessReview(accessReview)),
      field('Department responsibility routing',renderResponsibilityRouting()),
      field('Staff awards — manual monthly review',renderStaffAward(sources.awards,nowMs)),
      field('Staff appointment / HR authorization','**Not verified** by the bot; CEO/HR personnel decisions remain manual. No additional Staff register.')
    ],
    footer:{text:'Kings Logistics • Verified Discord role snapshot • Advisory only'},
    timestamp:snapshot.observedAt
  };
  if(lengthOf(embed)>MAX_EMBED)throw Error('Staff overview exceeds Discord embed budget; no partial publication.');
  return embed;
}
async function main() {
  const [members,roles,channels,bot,guild]=await Promise.all([allMembers(),discord('/guilds/'+GUILD+'/roles'),discord('/guilds/'+GUILD+'/channels'),discord('/users/@me'),discord('/guilds/'+GUILD).catch(()=>null)]);
  const target=await channel(channels);
  if (!bot?.id) throw Error('Cannot verify Kings Bot identity; refusing dashboard write');
  const organization=currentStaffOrganizationSnapshot(members,roles);
  const statistics=readStaffChangeSummary();
  const upstream=process.env.KINGS_STAFF_MANAGEMENT_RUN_STARTED_AT;
  if(upstream){
    const start=Date.parse(upstream),observed=Date.parse(statistics?.updatedAt||'');
    if(!Number.isFinite(start)||!Number.isFinite(observed)||observed<start||observed>Date.now()||Date.now()-observed>45*60000)
      throw Error('Trusted upstream Staff Management observation was not confirmed in persisted state.');
  }
  const review=staffReviewWorklist(organization,statistics);
  const accessReview=reviewStaffAccess({guild,guildId:GUILD,members,roles,channels,botId:bot.id});
  const observedNow=Date.now();
  const staffStatisticsBinding=staffStatisticsObservation(statistics,organization,observedNow);
  const embed=makeEmbed(members,roles,organization,review,accessReview,{statistics,
    trial:readAggregate('staff-trial-review-summary.json'),awards:readAggregate('awards-catalog.json')},observedNow);
  let stored=null;
  if(fs.existsSync(STATE)) {
    try {stored=JSON.parse(fs.readFileSync(STATE,'utf8'));}
    catch {throw Error('Corrupt Staff live overview state; refusing to reset or recreate');}
    if(stored?.version!==1 ||
       String(stored?.channelId||'')!==String(target.id) ||
       !/^\d{17,20}$/.test(String(stored?.messageId||''))){
      throw Error('Invalid or conflicting Staff live overview ownership state; refusing to publish');
    }
  }
  if(String(target?.guild_id||'')!==String(GUILD))
    throw Error('Staff live overview channel belongs to a different guild');
  const payload={embeds:[embed],allowed_mentions:{parse:[]}};
  let messageId=stored?.messageId||null;
  if(messageId) {
    // No GET 404 -> silent discovery/POST fallbacks; never duplicate a fixed
    // dashboard when the original message was removed or access changed.
    const old=await discord('/channels/'+target.id+'/messages/'+messageId);
    if(String(old?.author?.id||'')!==String(bot.id) || old?.webhook_id ||
       !old?.embeds?.some(e=>e.title==='👔 '+MARKER))
      throw Error('Stored Staff live overview is not bot-owned or has wrong title');
  } else {
    // Migration of an already existing bot-owned dashboard is allowed.
    // Initial publication, duplicate owned messages and partial 100-message
    // history require an explicit manual recovery outside this automation.
    const recent=await discord('/channels/'+target.id+'/messages?limit=100');
    if(!Array.isArray(recent)||recent.length>=100)
      throw Error('Staff live overview message history not exhaustive; refusing publication');
    const owned=recent.filter(m=>String(m.author?.id||'')===String(bot.id) && !m.webhook_id &&
      m.embeds?.some(e=>e.title==='👔 '+MARKER));
    if(owned.length!==1 || !/^\d{17,20}$/.test(String(owned[0]?.id||'')))
      throw Error('Staff live overview needs exactly one verified existing bot-owned message');
    messageId=owned[0].id;
  }
  const sent=await discord('/channels/'+target.id+'/messages/'+messageId,'PATCH',payload);
  if(String(sent?.id||'')!==String(messageId))
    throw Error('Staff live overview Discord PATCH did not confirm stored message ID');
  // A PATCH response ID alone does not prove the actual published counts.
  const readback=await discord('/channels/'+target.id+'/messages/'+messageId);
  const published=readback?.embeds?.find(e=>e.title===embed.title);
  const fieldsEqual=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((f,i)=>f.name===b[i].name&&f.value===b[i].value&&Boolean(f.inline)===Boolean(b[i].inline));
  if(String(readback?.id||'')!==String(messageId)||String(readback?.author?.id||'')!==String(bot.id)||
     readback?.webhook_id||!published||published.description!==embed.description||published.color!==embed.color||
     published.footer?.text!==embed.footer.text||Date.parse(published.timestamp)!==Date.parse(embed.timestamp)||!fieldsEqual(published.fields,embed.fields))
    throw Error('Staff live overview exact message readback not verified; state unchanged.');
  fs.mkdirSync(path.dirname(STATE),{recursive:true});
  fs.writeFileSync(STATE,JSON.stringify({
    version:1,channelId:target.id,messageId,
    updatedAt:new Date().toISOString(),
    totalStaff:organization.hierarchyStaff,
    organization,
    staffStatisticsObservation:staffStatisticsBinding,
    responsibilityReview:review,
    accessReview
  },null,2)+'\n');
  console.log('Staff statistics generation: '+staffStatisticsBinding.status+'; existing message readback verified.');
  console.log('Staff role and access review: '+accessReview.status+'; observed department checks '+accessReview.departments.filter(r=>['review','matches-observed-policy'].includes(r.status)).length+'; no role or permission changes.');
  console.log('Live Staff hierarchy overview updated; unique Staff '+organization.hierarchyStaff+'; concrete position '+organization.staffWithConcretePosition+'; department '+organization.staffWithKnownDepartment+'; review indicators '+review.items.length+'; exact readback and message identity verified.');
}
main().catch(e=>{console.error('Kings Staff hierarchy overview failed: '+String(e?.message||'unknown error'));process.exitCode=1;});
