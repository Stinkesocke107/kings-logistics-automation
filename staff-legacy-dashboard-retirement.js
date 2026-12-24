'use strict';
// One CEO-authorized retirement, not a general message cleanup utility.
// No member, role, channel or arbitrary message mutation. Keep the historical
// pointer in the old state and verify the actual canonical replacement first.
const fs=require('node:fs');
const path=require('node:path');
const {CONTRACTS,verifyEmbed}=require('./discord-leadership-content-audit');
const GUILD='1114967437788577792',CHANNEL='1551675877178474526';
const OLD='1559442680478441483',CURRENT='1559808918761373737';
const OLD_TITLE='🛡️ Kings Staff Leadership Dashboard';
const CURRENT_TITLE='👔 Kings Staff Leadership — Live Role Overview';
const AUTHORIZATION='CEO-2026-12-24-old-staff-only';
const currentContract=CONTRACTS.find(c=>c.key==='staff');
const route=id=>'/channels/'+CHANNEL+'/messages/'+id;
const ID=/^\d{17,22}$/;
const fresh=(at,now)=>{
  const t=Date.parse(at||'');
  return Number.isFinite(t)&&t<=now&&now-t<=45*60000;
};
function validateState(legacy,canonical,now){
  if(legacy?.messageIds?.staff!==OLD||canonical?.version!==1||canonical?.channelId!==CHANNEL||canonical?.messageId!==CURRENT||
     OLD===CURRENT||!fresh(canonical.updatedAt,now)||!Number.isSafeInteger(canonical.totalStaff)||canonical.totalStaff<0||
     canonical.staffStatisticsObservation?.status!=='matched'||
     !fresh(canonical.staffStatisticsObservation.observedAt,now))
    throw Error('Verified exact Staff replacement state unavailable.');
}
function checkCurrent(message,botId,canonical,now){
  const embeds=message?.embeds;
  if(message?.webhook_id||embeds?.length!==1||embeds[0].title!==CURRENT_TITLE||
     verifyEmbed(message,currentContract,botId,CURRENT)||!fresh(embeds[0].timestamp,now))
    throw Error('Current Staff replacement message not verified.');
  const fields=embeds[0].fields;
  const count=fields.find(f=>f.name==='Total unique Staff hierarchy members')?.value;
  const stats=fields.find(f=>f.name==='Staff statistics (UTC)')?.value;
  const source='Source: <t:'+Math.floor(Date.parse(canonical.staffStatisticsObservation.observedAt)/1000)+':R> UTC.';
  if(count!=='**'+canonical.totalStaff+'**'||!stats?.endsWith(source))
    throw Error('Current Staff replacement content does not match verified state.');
  return JSON.stringify([embeds[0].title,embeds[0].description,embeds[0].fields,embeds[0].footer,embeds[0].timestamp]);
}
function checkLegacy(message,botId){
  if(message?.id!==OLD||message?.channel_id!==CHANNEL||message?.author?.id!==botId||message.webhook_id||
     message.embeds?.length!==1||message.embeds[0].title!==OLD_TITLE||message.attachments?.length||message.components?.length||
     (typeof message.content==='string'&&message.content.trim()))
    throw Error('Legacy Staff message is not the exact confirmed redundant bot dashboard.');
}
async function retire({approval,request,legacy,canonical,now=Date.now()}){
  if(approval!==AUTHORIZATION||typeof request!=='function')throw Error('Explicit one-time Staff retirement authorization missing.');
  validateState(legacy,canonical,now);
  const api=async methodRoute=>{
    const result=await request('GET',methodRoute);
    if(result.status!==200)throw Error('Staff retirement GET verification failed.');
    return result.body;
  };
  const bot=await api('/users/@me'),channel=await api('/channels/'+CHANNEL);
  if(!ID.test(String(bot?.id||''))||bot.bot!==true||channel?.id!==CHANNEL||channel.guild_id!==GUILD||Number(channel.type)!==0)
    throw Error('Staff retirement owner or channel identity unverified.');
  const current=await api(route(CURRENT));
  const signature=checkCurrent(current,bot.id,canonical,now);
  const absent=r=>r?.status===404&&r.body?.code===10008;
  const old=await request('GET',route(OLD));
  let status='already-absent';
  if(!absent(old)){
    if(old.status!==200)throw Error('Old Staff dashboard not verified; no deletion.');
    checkLegacy(old.body,bot.id);
    // Exactly one DELETE, only the authorized archival message. Even if the
    // response is ambiguous, reconcile with GET; never retry the mutation.
    let response;
    try{response=await request('DELETE',route(OLD));}catch{}
    const gone=await request('GET',route(OLD));
    if(!absent(gone))throw Error('Old Staff dashboard deletion not confirmed; no second DELETE.');
    status=response?.status===204?'removed':'absence-reconciled';
  }
  const after=await api(route(CURRENT));
  if(checkCurrent(after,bot.id,canonical,now)!==signature)
    throw Error('Canonical Staff replacement changed during retirement verification.');
  return {status,canonicalVerified:true,otherMessagesTouched:false};
}
async function discordRequest(method,pathname){
  const allowedGet=['/users/@me','/channels/'+CHANNEL,route(OLD),route(CURRENT)];
  if((method==='GET'&&!allowedGet.includes(pathname))||(method==='DELETE'&&pathname!==route(OLD))||
     !['GET','DELETE'].includes(method))throw Error('Staff retirement request outside fixed scope.');
  const token=process.env.DISCORD_BOT_TOKEN;
  if(!token)throw Error('Staff retirement Bot configuration missing.');
  let response,text;
  try{
    response=await fetch('https://discord.com/api/v10'+pathname,{method,headers:{Authorization:'Bot '+token},signal:AbortSignal.timeout(15000)});
    text=await response.text();
  }catch{throw Error('Staff retirement transport unverified (path and body withheld).');}
  let body=null;
  try{body=text?JSON.parse(text):null;}catch{}
  return {status:response.status,body};
}
async function main(){
  const data=name=>JSON.parse(fs.readFileSync(path.join(__dirname,'data',name),'utf8'));
  const r=await retire({approval:process.env.KINGS_STAFF_RETIREMENT_APPROVAL,request:discordRequest,
    legacy:data('leadership-dashboard-state.json'),canonical:data('staff-leadership-live-overview.json')});
  console.log('STAFF_LEGACY_RETIREMENT_VERIFIED: '+r.status+'; replacement readback verified; no other message touched.');
}
if(require.main===module)main().catch(e=>{console.error('Staff legacy retirement not confirmed:',e.message);process.exitCode=1;});
module.exports={retire,validateState,checkCurrent,checkLegacy,GUILD,CHANNEL,OLD,CURRENT,AUTHORIZATION,OLD_TITLE,CURRENT_TITLE};
