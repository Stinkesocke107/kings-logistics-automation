'use strict';
// Reuse the existing onboarding writer cadence and protected register.
// The Loyalty workflow consumes the same verified snapshot, GET-only.
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('./driver-register-completeness');
const {loadRegister,MAX_MESSAGES}=require('./driver-loyalty-register');
const {verifyReviewDestination}=require('./driver-loyalty-review');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {resolveDriverMembershipRoles}=require('./driver-welcome-register-review');
const {fetchRoleAuditWindow}=require('./driver-discord-role-evidence');
const {auditHrDecisions}=require('./hr-driver-decision-audit');
const {LOOKBACK,planReturnStarts,formatReturnRecord,isOwnedReturnMessage}=require('./driver-loyalty-return-evidence');

const ID=/^[1-9]\d{16,19}$/;
const GUILD='/guilds/'+GUILD_ID,CHANNEL='/channels/'+REGISTER_CHANNEL_ID,ROUTE=CHANNEL+'/messages';
function returnRequest({token,mode='preview',transport=fetch}){
  if(!token||!['preview','live'].includes(mode))throw Error('Private Loyalty return credentials or mode unavailable.');
  return async(path,method='GET',body)=>{
    const oneMessage=path.startsWith(ROUTE+'/')&&ID.test(path.slice(ROUTE.length+1));
    const read=path==='/users/@me'||path===GUILD||path===GUILD+'/roles'||path===GUILD+'/channels'||
      path.startsWith(GUILD+'/members?')||path.startsWith(GUILD+'/audit-logs?')||
      path===CHANNEL||path.startsWith(ROUTE+'?')||oneMessage;
    if(!(method==='GET'&&read)&&!(method==='POST'&&mode==='live'&&path===ROUTE))
      throw Error('Loyalty return request outside authorized scope.');
    const reply=await transport('https://discord.com/api/v10'+path,{method,headers:{
      Authorization:'Bot '+token,'Content-Type':'application/json','User-Agent':'Kings Private Loyalty Return/1.0'},
      body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!reply?.ok)throw Error('Private Loyalty return source HTTP '+Number(reply?.status||0)+'.');
    try{return await reply.json();}catch{throw Error('Private Loyalty return response invalid.');}
  };
}

async function readReturnSnapshot({token,channelId=process.env.KINGS_HR_DECISIONS_CHANNEL_ID,
  transport=fetch,now=new Date(),initial=null}={}){
  if(!channelId)throw Error('Private HR return source not configured; no Loyalty plan.');
  const get=returnRequest({token,transport});
  let bot=initial?.bot,roles=initial?.roles,members=initial?.members;
  if(!initial)[bot,roles,members]=await Promise.all([
    get('/users/@me'),get(GUILD+'/roles'),readCompleteGuildMembers(get,GUILD_ID)]);
  const [channel,guild]=await Promise.all([get(CHANNEL),get(GUILD)]);
  verifyReviewDestination({channel,roles,members,bot,ownerId:guild?.owner_id});
  const register=initial?.register||await loadRegister(get,GUILD_ID,roles,members,bot.id,
    {channelId:REGISTER_CHANNEL_ID,includeMessageCount:true,includeLoyaltyReturns:true});
  if(!register.enabled||register.channelId!==REGISTER_CHANNEL_ID||!(register.loyaltyReturns instanceof Map))
    throw Error('Verified original and return register unavailable.');
  let decisions=null;
  await auditHrDecisions({token,channelId,transport,privateReturnSink:projection=>{
    if(projection.botId!==bot.id||projection.sourceChannelId!==channelId)
      throw Error('Private HR return source identity differs.');
    decisions=projection.decisions;
  }});
  if(!(decisions instanceof Map))throw Error('Verified HR return projection unavailable.');
  const {driverRole}=resolveDriverMembershipRoles(roles);
  const audit=await fetchRoleAuditWindow(get,GUILD_ID,{since:new Date(now.getTime()-LOOKBACK),maxPages:100});
  const plan=planReturnStarts({members,roleId:driverRole.id,register,decisions,audit,now});
  return {bot,roles,members,register,plan};
}

async function runReturnReconciliation({token=process.env.DISCORD_BOT_TOKEN,
  channelId=process.env.KINGS_HR_DECISIONS_CHANNEL_ID,mode='preview',authorization,
  transport=fetch,clock=()=>new Date()}={}){
  if(!['preview','live'].includes(mode)||(mode==='live'&&authorization!=='confirmed'))
    throw Error('Private Loyalty return persistence not authorized.');
  const request=returnRequest({token,mode,transport});
  const snapshot=()=>readReturnSnapshot({token,channelId,transport,now:clock()});
  const first=await snapshot(),candidates=first.plan.create;
  let created=0,existing=0;
  if(mode==='live')for(const entry of candidates.slice(0,5)){
    // Recheck the entire verified live scope and approval before each append.
    const current=await snapshot();
    const saved=current.register.loyaltyReturns.get(entry.userId);
    if(saved?.grantId===entry.grantId&&current.plan.ready.has(entry.userId)){existing++;continue;}
    if(!current.plan.create.some(x=>x.userId===entry.userId&&x.grantId===entry.grantId)||
      !Number.isSafeInteger(current.register.scannedMessages)||current.register.scannedMessages>=MAX_MESSAGES-1)
      throw Error('Verified Loyalty return plan or register capacity changed; no further writes.');
    // Recheck the privacy boundary and current membership after the full
    // history/HR scan, immediately before the only permitted POST.
    const [channel,roles,members,guild]=await Promise.all([
      request(CHANNEL),request(GUILD+'/roles'),readCompleteGuildMembers(request,GUILD_ID),request(GUILD)]);
    verifyReviewDestination({channel,roles,members,bot:current.bot,ownerId:guild?.owner_id});
    const {driverRole}=resolveDriverMembershipRoles(roles);
    const before=current.members.find(m=>m?.user?.id===entry.userId);
    const present=members.find(m=>m?.user?.id===entry.userId);
    if(!before||!present||present.user.bot||present.joined_at!==before.joined_at||
       !present.roles.includes(driverRole.id))
      throw Error('Current Driver membership changed; no return record written.');
    const content=formatReturnRecord(entry.userId,entry.grantId,clock());
    // One writer workflow; on a failed or uncertain send, stop. A retry
    // must re-read the register before any POST. No edits/deletes/pings.
    const written=await request(ROUTE,'POST',{content,allowed_mentions:{parse:[]},
      nonce:entry.grantId,enforce_nonce:true});
    if(!ID.test(written?.id))throw Error('Private Loyalty return creation unconfirmed.');
    const stored=await request(ROUTE+'/'+written.id);
    if(stored?.id!==written.id||stored.content!==content||
      !isOwnedReturnMessage(stored,{botId:current.bot.id,guildId:GUILD_ID,channelId:REGISTER_CHANNEL_ID},clock()))
      throw Error('Private Loyalty return exact readback unverified.');
    const verified=await snapshot();
    if(verified.register.loyaltyReturns.get(entry.userId)?.grantId!==entry.grantId||
       !verified.plan.ready.has(entry.userId))
      throw Error('Persisted Loyalty return not verified in current sources.');
    created++;
  }
  return {mode,verifiedStarts:first.plan.ready.size,awaitingReview:first.plan.pending.size,
    eligible:candidates.length,created,existing,deferred:mode==='live'?Math.max(0,candidates.length-5):candidates.length};
}
if(require.main===module)runReturnReconciliation({mode:process.env.KINGS_AUTO_REGISTER_MODE||'preview',
  authorization:process.env.KINGS_AUTO_REGISTER_AUTHORIZATION}).then(s=>{
  console.log('Private Loyalty return reconciliation: '+JSON.stringify(s)+'. No roles changed.');
}).catch(()=>{
  console.error('Private Loyalty return reconciliation failed; personal details withheld.');
  process.exitCode=1;
});
module.exports={returnRequest,readReturnSnapshot,runReturnReconciliation};
