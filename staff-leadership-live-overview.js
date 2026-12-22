'use strict';
const fs = require('fs');
const path = require('path');
const {currentStaffRoleSnapshot,currentStaffOrganizationSnapshot}=require('./kings-staff-role-source');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {staffReviewWorklist,renderStaffWorklist,renderResponsibilityRouting}=require('./kings-staff-responsibility-source');
const {reviewStaffAccess,renderStaffAccessReview,unavailable}=require('./kings-staff-access-review');
const {confirmedChannelTarget,normalizeChannelName,resolveChannelReference}=require('./kings-discord-channel-source');
const API = 'https://discord.com/api/v10';
const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const NAME = process.env.STAFF_LEADERSHIP_CHANNEL_NAME || 'staff-leadership';
const STATE = path.join(__dirname, 'data', 'staff-leadership-live-overview.json');
const STAFF_UPDATE_SUMMARY=path.join(__dirname,'data','staff-discord-updates-summary.json');
function readStaffChangeSummary(){
  // Read only the existing aggregate; never decrypt or publish personnel records.
  try{return JSON.parse(fs.readFileSync(STAFF_UPDATE_SUMMARY,'utf8'));}catch{return null;}
}
const MARKER = 'Kings Staff Leadership — Live Role Overview';
async function discord(route, method='GET', body) {
  if (!TOKEN) throw Error('DISCORD_BOT_TOKEN is missing');
  // This is an UPDATE-ONLY dashboard. A bot must never silently replace a
  // missing stored message with another post or modify Staff roles/members.
  if (!['GET','PATCH'].includes(method)) throw Error('Staff role dashboard method blocked');
  if(method==='PATCH' && !/^\/channels\/\d{17,20}\/messages\/\d{17,20}$/.test(route))
    throw Error('Staff role dashboard write outside fixed message blocked');
  const response = await fetch(API+route, {method, headers:{Authorization:'Bot '+TOKEN,'Content-Type':'application/json'}, body:body?JSON.stringify(body):undefined, signal:AbortSignal.timeout(20000)});
  const result = await response.text();
  if (!response.ok) throw Error('Discord API HTTP '+response.status+' (body and path withheld)');
  if(!result)return null;
  try{return JSON.parse(result);}
  catch{throw Error('Discord API returned invalid JSON (body withheld)');}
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
function makeEmbed(members, roles, organization=currentStaffOrganizationSnapshot(members,roles), review=staffReviewWorklist(organization,null),accessReview=unavailable()) {
  const snapshot=currentStaffRoleSnapshot(members,roles);
  const fields=snapshot.roleCounts.map(r=>({
    name:r.label,value:'**'+r.count+'** members',inline:true
  }));
  return {title:'👔 '+MARKER,
    description:'Current Discord Staff hierarchy roles only. A role does NOT prove an HR-approved Staff appointment. The hierarchy total counts each person once. Department and supplementary role counts are observations and can overlap. TruckersMP VTC Staff classification is separate.',
    color:0x182DFF,
    fields:[
      {name:'Total unique Staff hierarchy members',value:'**'+snapshot.uniqueStaffRoleHolders+'**',inline:false},
      ...fields,
      ...(snapshot.hierarchyIdentityAdvisories.length?[{name:'Hierarchy identity review',value:snapshot.hierarchyIdentityAdvisories.map(row=>row.label+': '+row.additionalSameNameRoles+' additional same-name role(s), '+row.additionalRoleHolders+' human holder(s). Only confirmed IDs count.').join('\n'),inline:false}]:[]),
      ...organization.supplemental.map(row=>({name:row.label,value:row.status==='verified'?'**'+row.count+'** members (hierarchy overlap '+row.hierarchyOverlap+')':'Not verified — '+row.status+' role',inline:true})),
      {name:'Department assignments (hierarchy Staff)',value:organization.departmentCounts.map(row=>row.label+': **'+row.count+'**').join('\n'),inline:false},
      {name:'Position / department coverage',value:'Concrete position: **'+organization.staffWithConcretePosition+'/'+organization.hierarchyStaff+'**\nRecognized department: **'+organization.staffWithKnownDepartment+'/'+organization.hierarchyStaff+'**\nUnknown positions or departments remain unassigned for review.',inline:false},
      {name:'Staff review priorities',value:renderStaffWorklist(review),inline:false},
      {name:'Department responsibility routing',value:renderResponsibilityRouting(),inline:false},
      {name:'Role and department access review',value:renderStaffAccessReview(accessReview),inline:false},
      {name:'Staff appointment / HR authorization',value:'**Not verified** — no authorized HR Staff appointment register connected.',inline:false}
    ],
    footer:{text:'Kings Logistics • Verified Discord role snapshot • Advisory only'},
    timestamp:snapshot.observedAt
  };
}
async function main() {
  const [members,roles,channels,bot,guild]=await Promise.all([allMembers(),discord('/guilds/'+GUILD+'/roles'),discord('/guilds/'+GUILD+'/channels'),discord('/users/@me'),discord('/guilds/'+GUILD).catch(()=>null)]);
  const target=await channel(channels);
  if (!bot?.id) throw Error('Cannot verify Kings Bot identity; refusing dashboard write');
  const organization=currentStaffOrganizationSnapshot(members,roles);
  const review=staffReviewWorklist(organization,readStaffChangeSummary());
  const accessReview=reviewStaffAccess({guild,guildId:GUILD,members,roles,channels,botId:bot.id});
  const embed=makeEmbed(members,roles,organization,review,accessReview);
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
    responsibilityReview:review,
    accessReview
  },null,2)+'\n');
  console.log('Staff role and access review: '+accessReview.status+'; observed department checks '+accessReview.departments.filter(r=>['review','matches-observed-policy'].includes(r.status)).length+'; no role or permission changes.');
  console.log('Live Staff hierarchy overview updated; unique Staff '+organization.hierarchyStaff+'; concrete position '+organization.staffWithConcretePosition+'; department '+organization.staffWithKnownDepartment+'; review indicators '+review.items.length+'; exact readback and message identity verified.');
}
main().catch(e=>{console.error('Kings Staff hierarchy overview failed: '+String(e?.message||'unknown error'));process.exitCode=1;});
