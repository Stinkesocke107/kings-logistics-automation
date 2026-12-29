'use strict';
// System 02 Discord-only migration: read existing encrypted stores, the
// authoritative Discord roster/register and existing private command channel.
// No state writes, command processing, platform API calls or role changes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('./driver-register-completeness');
const {confirmedChannelTarget}=require('./kings-discord-channel-source');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {currentDrivers,assertPrivateLeadershipChannel}=require('./driver-welcome-register-review');
const {loadRegister}=require('./driver-loyalty-register');
const {verifyReviewDestination}=require('./driver-loyalty-review');
const {basePermissions,effectiveChannelPermissions}=require('./discord-permission-audit');
const LEADERSHIP=confirmedChannelTarget('driver-leadership').id;
const ID=/^[1-9]\d{16,19}$/;
const GALAXY='697498867754729482';
const ADMIN=8n,VIEW=1024n,SEND=2048n,HISTORY=65536n;
const AUTHORIZED=new Set(['founder-ceo','ceo-founder','ceo','kings-founder-ceo','kings-ceo-founder','kings-ceo','head-of-hr','hr-manager','driver-operations-manager']);
function failure(code){throw Error(code);}
function exactId(id){return typeof id==='string'&&ID.test(id);}
function normalize(s){return String(s||'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');}
function decodeState(container,secret,domain){
  if(typeof secret!=='string'||secret.length<32||container?.encrypted!==true||
    container.algorithm!=='aes-256-gcm')failure('encrypted-state-invalid');
  const raw=(s)=>{if(typeof s!=='string'||!s.length)failure('encrypted-state-invalid');return Buffer.from(s,'base64');};
  const iv=raw(container.iv),tag=raw(container.authTag),data=raw(container.ciphertext);
  if(iv.length!==12||tag.length!==16||!data.length)failure('encrypted-state-invalid');
  try{
    const key=crypto.createHash('sha256').update(domain+'\0').update(secret).digest();
    const d=crypto.createDecipheriv('aes-256-gcm',key,iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(data),d.final()]).toString('utf8'));
  }catch{failure('encrypted-state-invalid');}
}
function validDate(value){return typeof value==='string'&&Number.isFinite(Date.parse(value));}
function statusOfLeave(leave,now){
  if(!leave||!validDate(leave.startAt)||!validDate(leave.endAt)||
    (leave.closedAt!=null&&!validDate(leave.closedAt)))failure('legacy-leave-date-invalid');
  const start=Date.parse(leave.startAt),planned=Date.parse(leave.endAt);
  if(start>planned)failure('legacy-leave-date-invalid');
  // Early closure may be before a scheduled leave starts. Preserve it as ended.
  if(leave.closedAt!=null)return 'ended';
  return now<start?'scheduled':now<=planned?'active':'ended';
}
function platformKey(value){
  if(typeof value==='number'&&!Number.isSafeInteger(value))return null;
  const s=typeof value==='number'?String(value):value;
  return typeof s==='string'&&/^[1-9]\d{0,14}$/.test(s)?s:null;
}
// One-time continuity only: never invent a link or do network matching. Use
// an already-authorized record if and only if a live legacy LOA needs it.
function planLegacyLeaveMigration(loa,identities,now){
  if(!loa||loa.version!==1||!Array.isArray(loa.leaves)||
    !(loa.lastProcessedMessageId==null||/^\d{1,20}$/.test(loa.lastProcessedMessageId))||
    !(identities instanceof Map)||!Number.isFinite(now))failure('legacy-loa-state-invalid');
  const byTmp=new Map();
  for(const [id,record] of identities){
    if(!exactId(id)||record?.userId!==id)failure('identity-source-invalid');
    const key=platformKey(record.platformIds?.truckersmp);
    if(!key)continue;
    const matches=byTmp.get(key)||[];matches.push(id);byTmp.set(key,matches);
  }
  const seen=new Set(),proposals=[],held=[];
  let active=0,scheduled=0,ended=0;
  for(const leave of loa.leaves){
    if(typeof leave?.id!=='string'||!leave.id||seen.has(leave.id))failure('legacy-loa-state-invalid');
    seen.add(leave.id);
    const status=statusOfLeave(leave,now);
    if(status==='ended'){ended++;continue;}
    if(status==='active')active++;else scheduled++;
    const key=platformKey(leave.tmpId),matches=key?byTmp.get(key)||[]:[];
    if(matches.length!==1){held.push(leave.id);continue;}
    proposals.push({leaveId:leave.id,discordId:matches[0],status});
  }
  const counts=new Map();
  for(const p of proposals)counts.set(p.discordId,(counts.get(p.discordId)||0)+1);
  const transferable=proposals.filter(p=>counts.get(p.discordId)===1);
  held.push(...proposals.filter(p=>counts.get(p.discordId)!==1).map(p=>p.leaveId));
  return {transferable,held,counts:{total:loa.leaves.length,active,scheduled,ended,
    exactExistingRecord:transferable.length,held:held.length}};
}
function commandScope({channel,roles,members,bot,ownerId}){
  if(channel?.id!==LEADERSHIP||channel.guild_id!==GUILD_ID||!exactId(ownerId)||
    !exactId(bot?.id)||bot.bot!==true)failure('leadership-scope-invalid');
  assertPrivateLeadershipChannel(channel,roles,GUILD_ID,bot.id);
  const roleMap=new Map(roles.map(r=>[r.id,r]));
  let botReady=false;const authorizedIds=[];
  for(const member of members){
    const id=member.user.id,base=basePermissions(GUILD_ID,member.roles,roles);
    const effective=effectiveChannelPermissions(channel,GUILD_ID,id,member.roles,base);
    if(id===bot.id){botReady=member.user.bot===true&&
      (Boolean(base&ADMIN)||(effective&(VIEW|SEND|HISTORY))===(VIEW|SEND|HISTORY));continue;}
    if(id===ownerId&&member.user.bot!==true){authorizedIds.push(id);continue;}
    if(id===GALAXY&&member.user.bot===true)continue;
    if(base&ADMIN)failure('leadership-admin-unapproved');
    if(!(effective&VIEW))continue;
    const approved=member.user.bot!==true&&member.roles.some(r=>AUTHORIZED.has(normalize(roleMap.get(r)?.name)));
    if(!approved)failure('leadership-viewer-unapproved');
    if((effective&(VIEW|SEND|HISTORY))===(VIEW|SEND|HISTORY))authorizedIds.push(id);
  }
  if(!botReady||authorizedIds.length<1)failure('leadership-command-permissions-unverified');
  return {botReady,authorizedHumanWriters:authorizedIds.length,authorizedIds};
}
function request(token,transport,includeCommandScope=false){
  if(!token)failure('discord-token-unavailable');
  const guild='/guilds/'+GUILD_ID,reg='/channels/'+REGISTER_CHANNEL_ID;
  return async route=>{
    const registerRead=['/users/@me',guild,guild+'/roles',guild+'/channels',reg].includes(route)||
      route.startsWith(guild+'/members?')||route.startsWith(reg+'/messages?');
    const historicCommandRead=includeCommandScope&&
      (route==='/channels/'+LEADERSHIP||route.startsWith('/channels/'+LEADERSHIP+'/messages?')||
      (route.startsWith('/channels/'+LEADERSHIP+'/messages/')&&exactId(route.split('/').at(-1))));
    if(!registerRead&&!historicCommandRead)failure('request-outside-read-scope');
    const reply=await transport('https://discord.com/api/v10'+route,{method:'GET',headers:{
      Authorization:'Bot '+token,'User-Agent':'Kings Discord Management Membership/1.0'},
      redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!reply?.ok)failure('discord-source-unavailable');
    return reply.json();
  };
}
// Share the authoritative Driver/Trial classification with Driver Updates and
// register reconciliation. Preserve the underlying member objects and order
// for the existing private Management/register consumers.
function partitionDriverMembership(roles,members){
  const roster=currentDrivers(roles,members,{requireTrial:true});
  const byId=new Map(roster.map(row=>[row.discordId,row.role]));
  const current=members.filter(m=>byId.get(String(m.user.id))==='Driver');
  const trials=members.filter(m=>byId.get(String(m.user.id))==='Trial');
  if(!current.length)failure('discord-driver-roster-empty');
  return {current,trials};
}
async function readScope(token,transport=fetch,{includeCommandScope=false}={}){
  const get=request(token,transport,includeCommandScope);
  const guild='/guilds/'+GUILD_ID;
  const [bot,server,roles,members,registerChannel,leadership]=await Promise.all([
    get('/users/@me'),get(guild),get(guild+'/roles'),readCompleteGuildMembers(get,GUILD_ID),
    get('/channels/'+REGISTER_CHANNEL_ID),includeCommandScope?get('/channels/'+LEADERSHIP):null]);
  verifyReviewDestination({channel:registerChannel,roles,members,bot,ownerId:server.owner_id});
  const {current,trials}=partitionDriverMembership(roles,members);
  const register=await loadRegister(get,GUILD_ID,roles,members,bot.id,{channelId:REGISTER_CHANNEL_ID});
  if(!register.enabled||register.channelId!==REGISTER_CHANNEL_ID)failure('private-register-unavailable');
  const command=includeCommandScope?commandScope({channel:leadership,roles,members,bot,ownerId:server.owner_id}):null;
  return {get,bot,roles,members,current,trials,register,command};
}
async function previewMigration({token,secret,managementContainer,loaContainer,transport=fetch,now=new Date()}){
  const at=now.getTime();
  if(!Number.isFinite(at))failure('clock-invalid');
  const management=decodeState(managementContainer,secret,'kings-driver-management-v1');
  const loa=decodeState(loaContainer,secret,'kings-driver-loa-v1');
  if(management?.version!==3||!Array.isArray(management.drivers))failure('legacy-management-state-invalid');
  const {current,trials,register,command}=await readScope(token,transport,{includeCommandScope:true});
  const leave=planLegacyLeaveMigration(loa,register.identities,at);
  const registered=current.filter(m=>register.records.has(m.user.id)).length;
  return {mode:'read-only-preview',activeDrivers:current.length,trialOnly:trials.length,
    registered,missing:current.length-registered,legacyDriverRows:management.drivers.length,
    legacyCurrentDrivers:management.drivers.filter(d=>d.current===true).length,
    legacyLoa:leave.counts,commandPermissionsVerified:command.botReady,
    authorizedHumanWriters:command.authorizedHumanWriters,
    migrationReady:leave.held.length===0,externalApiQueries:0,discordWrites:0,stateWrites:0};
}
async function main(){
  console.log('Historical Discord LOA migration preview retired. Use the membership-only Driver Management preview.');
}

if(require.main===module)main().catch(()=>{console.error('Discord Driver Management migration preview failed closed; private details withheld.');process.exitCode=1;});
module.exports={decodeState,statusOfLeave,planLegacyLeaveMigration,commandScope,readScope,partitionDriverMembership,previewMigration,LEADERSHIP};
