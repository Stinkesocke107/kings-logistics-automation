'use strict';
// A single integration of the existing private Discord register, authoritative
// role ID, audit window, pure membership reducer, planner and safe publisher.
// No personnel decisions or role changes; individual evidence stays in memory.
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('./driver-register-completeness');
const {currentDrivers,DRIVER_ROLE_ID}=require('./driver-welcome-register-review');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {loadRegister,assertPrivateChannel}=require('./driver-loyalty-register');
const {permissionBits}=require('./private-text-reader-permissions');
const {fetchRoleAuditWindow}=require('./driver-discord-role-evidence');
const {applyMembershipBatch}=require('./driver-membership-history');
const {planRegister}=require('./driver-discord-register-plan');
const {publishAutomaticRegisterPlan}=require('./driver-discord-register-publisher');
const {auditHrDecisions}=require('./hr-driver-decision-audit');

// Confirmed full active-roster coverage, 2026-12-19, before automatic enrollment.
// CEO policy: use the first documented new grant after this baseline for an
// unregistered Driver; known prior membership or uncertain evidence needs review.
const POLICY_START_MS=Date.parse('2026-12-19T18:35:24.615Z');
const LOOKBACK_MS=44*86400000;
const API='https://discord.com/api/v10';
const ID=/^[1-9]\d{16,19}$/;
const REQUIRED=(1n<<10n)|(1n<<11n)|(1n<<16n);
const ADMIN=1n<<3n;
function auditWindowStart(now){
 if(!(now instanceof Date)||!Number.isFinite(now.getTime())||now.getTime()<POLICY_START_MS)
   throw Error('Automatic register policy baseline is not reached.');
 return new Date(now.getTime()-LOOKBACK_MS);
}
function planAutomaticDriverRegister({roles,members,register,audit,now=new Date()}){
 const since=auditWindowStart(now);
 if(!register?.enabled||register.channelId!==REGISTER_CHANNEL_ID||
     !(register.identities instanceof Map))throw Error('Verified private register required.');
 if(audit?.complete!==true||!Array.isArray(audit.entries)||
    audit.entries.some(e=>!ID.test(String(e?.id||''))||
      Number((BigInt(e.id)>>22n)+1420070400000n)<since.getTime()))
    throw Error('Verified bounded audit evidence required.');
 const activeIds=currentDrivers(roles,members).filter(d=>d.role==='Driver').map(d=>d.discordId);
 if(!activeIds.length)throw Error('No active Kings Drivers for automatic registration.');
 const byId=new Map(members.map(m=>[m.user.id,m]));
 const {history}=applyMembershipBatch({history:new Map(),cursor:null},
   {...audit,roleId:DRIVER_ROLE_ID,now});
 const dates=new Map(), firstMembershipIds=new Set();
 const reasons={noGrant:0,knownPriorOrConflicting:0,beforeBaseline:0,unsettled:0};
 for(const id of activeIds){
   if(register.identities.has(id))continue;
   const events=history.get(id)?.events??[];
   if(!events.length){reasons.noGrant++;continue;}
   if(events.length!==1||events[0].active!==true){reasons.knownPriorOrConflicting++;continue;}
   const at=new Date(events[0].at);
   if(at.getTime()<=POLICY_START_MS){reasons.beforeBaseline++;continue;}
   // joined_at is only a chronology guard, never a Kings joining date.
   const joined=new Date(byId.get(id)?.joined_at??'');
   if(!Number.isFinite(joined.getTime())||joined>at){reasons.knownPriorOrConflicting++;continue;}
   // Leave time for Discord audit entries to become visible and catch conflicts.
   if(now.getTime()-at.getTime()<120000){reasons.unsettled++;continue;}
   dates.set(id,at);
   firstMembershipIds.add(id);
 }
 const plan=planRegister({activeIds,previouslyActiveIds:[],identities:register.identities,
   verifiedJoinDates:dates,complete:true,historyVerified:false});
 return {plan,firstMembershipIds,reasons};
}
function botCanWriteRegister(channel,roles,members,botId){
 const byId=new Map(roles.map(r=>[String(r.id),r]));
 const bot=members.find(m=>m?.user?.id===botId&&m.user.bot===true);
 if(!bot||!Array.isArray(bot.roles)||byId.size!==roles.length||
    !byId.has(GUILD_ID)||!Array.isArray(channel?.permission_overwrites))
   throw Error('Cannot verify private register bot permissions.');
 let bits=permissionBits(byId.get(GUILD_ID)?.permissions,'Automatic register');
 for(const id of bot.roles){
   if(!byId.has(String(id)))throw Error('Cannot verify private register bot roles.');
   bits|=permissionBits(byId.get(String(id)).permissions,'Automatic register');
 }
 if(bits&ADMIN)return true;
 const ow=channel.permission_overwrites;
 const everyone=ow.find(o=>Number(o.type)===0&&String(o.id)===GUILD_ID);
 if(!everyone)throw Error('Cannot verify private register everyone overwrite.');
 const apply=(p,o)=>(p&~permissionBits(o.deny,'Automatic register'))|permissionBits(o.allow,'Automatic register');
 bits=apply(bits,everyone);
 let allow=0n,deny=0n;
 const assigned=new Set(bot.roles.map(String));
 for(const o of ow.filter(o=>Number(o.type)===0&&String(o.id)!==GUILD_ID&&assigned.has(String(o.id)))){
   allow|=permissionBits(o.allow,'Automatic register');
   deny|=permissionBits(o.deny,'Automatic register');
 }
 bits=(bits&~deny)|allow;
 const individual=ow.filter(o=>Number(o.type)===1&&String(o.id)===botId);
 if(individual.length>1)throw Error('Ambiguous private register bot overwrite.');
 if(individual.length)bits=apply(bits,individual[0]);
 return (bits&REQUIRED)===REQUIRED;
}
function makeRequest({token,mode,transport}){
 const guild='/guilds/'+GUILD_ID, channel='/channels/'+REGISTER_CHANNEL_ID;
 const route=channel+'/messages';
 const headers={Authorization:'Bot '+token,Accept:'application/json','Content-Type':'application/json',
   'User-Agent':'Kings Logistics Automatic Driver Register/1.0'};
 return async(path,method='GET',body)=>{
   const getAllowed=path==='/users/@me'||path===guild||path===guild+'/roles'||
     path===guild+'/channels'||path.startsWith(guild+'/members?')||
     (path.startsWith(guild+'/members/')&&ID.test(path.slice((guild+'/members/').length)))||
     path.startsWith(guild+'/audit-logs?')||path===channel||path.startsWith(route+'?')||
     (path.startsWith(route+'/')&&ID.test(path.slice((route+'/').length)));
   if(!(method==='GET'&&getAllowed)&&!(method==='POST'&&mode==='live'&&path===route))
     throw Error('Automatic registration request outside authorized scope.');
   const resource=path.startsWith(guild+'/audit-logs?')?'audit log':
     path.startsWith(channel)?'private register':'Discord sources';
   let response;
   try{response=await transport(API+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),
     signal:AbortSignal.timeout(15000),redirect:'error'});}catch{
     throw Error('Automatic register '+resource+' network request failed.');
   }
   if(!response?.ok)throw Error('Automatic register '+resource+' '+method+' HTTP '+Number(response?.status||0)+'.');
   try{return await response.json();}catch{throw Error('Automatic register invalid Discord response.');}
 };
}
// A role grant does not establish a first Kings membership when an HR
// return or conflicting/negative decision exists. Keep that identity in review.
function firstGrantAllowedByHr(entry,decisions){
 if(!(decisions instanceof Map))throw Error('Verified HR decision projection required.');
 const decision=decisions.get(entry.userId);
 return !decision||(!decision.hasReturn&&!decision.conflict&&decision.admission==='first'&&
   decision.decision==='approved'&&(!decision.membershipStart||decision.membershipStart===entry.joinedAt.toISOString().slice(0,10)));
}
async function runAutomaticDriverRegister({token,mode='preview',authorization,transport=fetch,now=new Date(),
 channelId=process.env.KINGS_HR_DECISIONS_CHANNEL_ID}={}){
 if(!token||!['preview','live'].includes(mode)||typeof transport!=='function'||
    (mode==='live'&&authorization!=='confirmed'))throw Error('Automatic registration mode not authorized.');
 const since=auditWindowStart(now);
 const request=makeRequest({token,mode,transport});
 const get=path=>request(path,'GET');
 const [bot,roles,members,guild,channel]=await Promise.all([
   get('/users/@me'),get('/guilds/'+GUILD_ID+'/roles'),
   readCompleteGuildMembers(get,GUILD_ID),get('/guilds/'+GUILD_ID),get('/channels/'+REGISTER_CHANNEL_ID)
 ]);
 if(!ID.test(String(bot?.id||''))||bot.bot!==true||!ID.test(String(guild?.owner_id||''))||
    !Array.isArray(roles)||channel?.id!==REGISTER_CHANNEL_ID)throw Error('Automatic register Discord sources unavailable.');
 assertPrivateChannel(channel,GUILD_ID,roles,members,guild.owner_id,bot.id);
 if(!botCanWriteRegister(channel,roles,members,bot.id))
   throw Error('Kings bot lacks View Channel, Send Messages or Read Message History in the private register.');
 const register=await loadRegister(get,GUILD_ID,roles,members,bot.id,{channelId:REGISTER_CHANNEL_ID});
 // Even with no missing drivers, exercise audit access in a read-only preflight.
 const audit=await fetchRoleAuditWindow(get,GUILD_ID,{since,maxPages:100});
 const result=planAutomaticDriverRegister({roles,members,register,audit,now});
 const readHr=async()=>{
   let decisions=null;
   await auditHrDecisions({token,channelId,transport,privateReturnSink:projection=>{
     if(projection.botId!==bot.id||projection.sourceChannelId!==channelId)throw Error('Private HR register guard identity mismatch.');
     decisions=projection.decisions;
   }});
   if(!(decisions instanceof Map))throw Error('Private HR register guard unavailable.');
   return decisions;
 };
 const decisions=result.plan.create.length?await readHr():new Map();
 const eligible=result.plan.create.filter(entry=>firstGrantAllowedByHr(entry,decisions));
 const held=result.plan.create.length-eligible.length;
 const bounded={...result.plan,create:eligible.slice(0,10)};
 const publication=await publishAutomaticRegisterPlan({request,plan:bounded,
   firstMembershipIds:result.firstMembershipIds,mode,authorization,now,
   beforeCreate:async entry=>{
     if(!firstGrantAllowedByHr(entry,await readHr()))throw Error('HR first-grant evidence changed; no new original date.');
   }});
 return {mode,registered:result.plan.retain.length,eligible:eligible.length,
   pendingReview:result.plan.review.length+held,deferred:eligible.length-bounded.create.length,
   ...result.reasons,created:publication.created,existing:publication.existing};
}
if(require.main===module){
 runAutomaticDriverRegister({token:process.env.DISCORD_BOT_TOKEN,
   mode:process.env.KINGS_AUTO_REGISTER_MODE||'preview',
   authorization:process.env.KINGS_AUTO_REGISTER_AUTHORIZATION}).then(s=>{
   // Aggregates only. Do not pipe individual user IDs, dates, audit entries or
   // request bodies into public GitHub Actions logs.
   console.log('Private automatic Kings Driver register: '+JSON.stringify(s)+
     '. No personnel or role changes.');
 }).catch(error=>{
   const msg=String(error?.message||'');
   const safe=/^Automatic register (audit log|private register|Discord sources) (GET|POST) HTTP \d{3}\.$/.test(msg)||
     msg==='Kings bot lacks View Channel, Send Messages or Read Message History in the private register.';
   console.error(safe?msg:'Private automatic Driver register failed; sensitive details withheld.');
   process.exitCode=1;
 });
}
module.exports={planAutomaticDriverRegister,botCanWriteRegister,runAutomaticDriverRegister,auditWindowStart,firstGrantAllowedByHr};
