'use strict';
// Private register writer. The existing onboarding workflow uses the guarded reconciliation.
// The caller must establish policy-eligible, verified role-grant evidence before
// supplying the plan and scope, and serialize writer jobs. Never log inputs.
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('./driver-register-completeness');
const {prepareRegisterMessages}=require('./driver-discord-register-plan');
const {formatAutomaticRecord}=require('./driver-identity-register');
const {loadRegister,authorizedAutomaticRegisterMessage,MAX_MESSAGES}=require('./driver-loyalty-register');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {currentDrivers}=require('./driver-welcome-register-review');

async function publishAutomaticRegisterPlan({
 request,plan,firstMembershipIds,mode='preview',authorization,now=new Date(),beforeCreate=null
}={}) {
  if(typeof request!=='function'||!['preview','live'].includes(mode)||
      !(firstMembershipIds instanceof Set)||!Array.isArray(plan?.create)||
      plan.create.some(entry=>!firstMembershipIds.has(entry?.userId)))
    throw Error('Verified first-membership plan required.');
  if(beforeCreate!==null&&typeof beforeCreate!=='function')throw Error('Invalid private register pre-write check.');
  const contents=prepareRegisterMessages(plan,new Map(),now);
  if(mode==='preview')return {planned:contents.length,created:0,existing:0};
  if(authorization!=='confirmed')throw Error('Automatic register writing is not enabled.');
  // A bounded batch is safer than a large unreviewed migration.
  if(contents.length>10)throw Error('Automatic register batch exceeds safe limit.');
  if(!contents.length)return {planned:0,created:0,existing:0};
  const get=path=>request(path,'GET');
  const bot=await get('/users/@me');
  if(typeof bot?.id!=='string'||!/^\d{17,20}$/.test(bot.id)||bot.bot!==true)
    throw Error('Cannot verify Kings register bot.');
  const route='/channels/'+REGISTER_CHANNEL_ID+'/messages';
  async function snapshot(){
    const roles=await get('/guilds/'+GUILD_ID+'/roles');
    const members=await readCompleteGuildMembers(get,GUILD_ID);
    const register=await loadRegister(get,GUILD_ID,roles,members,bot.id,
      {channelId:REGISTER_CHANNEL_ID,includeMessageCount:true});
    if(!register.enabled||register.channelId!==REGISTER_CHANNEL_ID)
      throw Error('Private automatic register unavailable.');
    return {roles,members,register};
  }
  let created=0,existing=0;
  for(let i=0;i<contents.length;i++){
    const entry=plan.create[i], content=contents[i];
    const {roles,members,register}=await snapshot();
    if(register.records.has(entry.userId)){
      if(formatAutomaticRecord(entry.userId,register.records.get(entry.userId),now)!==content)
        throw Error('Existing original registration conflicts with proposed date; review required.');
      existing++;continue;
    }
    if(!Number.isInteger(register.scannedMessages)||register.scannedMessages>=MAX_MESSAGES-1)
      throw Error('Private automatic register capacity exhausted; no write.');
    const active=currentDrivers(roles,members).some(d=>d.discordId===entry.userId&&d.role==='Driver');
    if(!active)throw Error('Planned driver is no longer active; no write.');
    const expected=beforeCreate?await beforeCreate(entry):null;
    const member=await get('/guilds/'+GUILD_ID+'/members/'+entry.userId);
    if(member?.user?.id!==entry.userId||!currentDrivers(roles,[member]).some(d=>d.role==='Driver')||
       (expected&&(!Number.isFinite(Date.parse(expected.joinedAt))||Date.parse(member.joined_at)!==Date.parse(expected.joinedAt))))
      throw Error('Planned driver role no longer verified; no write.');
    // No pings, public records, edits, deletes or role mutations. A retry must
    // re-read the register first instead of blindly posting again.
    const written=await request(route,'POST',{content,allowed_mentions:{parse:[]}});
    if(typeof written?.id!=='string'||!/^\d{17,20}$/.test(written.id))
      throw Error('Automatic register message creation not confirmed.');
    const stored=await get(route+'/'+written.id);
    if(stored?.id!==written.id||stored.content!==content||
       !authorizedAutomaticRegisterMessage(stored,{botId:bot.id,guildId:GUILD_ID,channelId:REGISTER_CHANNEL_ID}))
      throw Error('Automatic register message readback failed.');
    const verified=(await snapshot()).register;
    if(!verified.records.has(entry.userId)||
       formatAutomaticRecord(entry.userId,verified.records.get(entry.userId),now)!==content)
      throw Error('Automatic register entry not verified after write.');
    created++;
  }
  return {planned:contents.length,created,existing};
}
module.exports={publishAutomaticRegisterPlan};
