'use strict';
// Dedicated, explicitly authorized data-only route. The durable state stores
// only two source message pointers, attachment positions, sizes and statuses
// inside the existing authenticated encrypted Event state.
const fs=require('node:fs');
const {GUILD}=require('./event-invitation-tracker-source');
const {client,restore}=require('./event-original-backup-discord');
const {diagnose,summary}=require('./event-original-attachment-diagnosis');
const {decryptEventState,encryptEventState,validateDiagnosis}=require('./event-leadership-state');
const {buildEventPrivateReviewEmbed}=require('./event-leadership-dashboard-embed');
const {syncPrivateReview,open}=require('./event-operations-dashboard-delivery');
const {preflight,roleIdsFromSecret}=require('./event-operations-discord-review-source');
const {inspectEventOperationsAccess,eventLeadershipPublicationAllowed}=require('./kings-staff-access-review');
const ID=/^[1-9][0-9]{16,21}(?![\s\S])/;
const RUN=/^[1-9][0-9]{5,19}(?![\s\S])/;
const STATE='data/event-leadership-report-state.json',DASH='data/leadership-dashboard-state.json';
function fail(){throw Error('EVENT_ATTACHMENT_DIAGNOSIS_UNVERIFIED');}
function stateFromDisk(secret,read=fs.readFileSync){
 const container=JSON.parse(read(STATE,'utf8'));
 if(container?.encrypted!==true||container.algorithm!=='aes-256-gcm')fail();
 return decryptEventState(container,secret);
}
async function capture({runId,secret,token,backupChannel,transport=fetch,read=fs.readFileSync,write=fs.writeFileSync}){
 if(!RUN.test(runId||'')||!ID.test(backupChannel||''))fail();
 const api=client({token,transport}),bot=await api.get('/users/@me');
 if(!ID.test(bot?.id||'')||bot.bot!==true)fail();
 let diagnosis;
 // Access, ownership, parts, hash, AEAD and manifest must all pass BEFORE
 // diagnosis may access any original message. No POST or PATCH in this step.
 await restore({api,guildId:GUILD,channelId:backupChannel,botId:bot.id,runId,secret,
  onVerified:async data=>{diagnosis=await diagnose(data,{backupRunId:runId,token,transport});}});
 validateDiagnosis(diagnosis);
 const state=stateFromDisk(secret,read);
 const next=encryptEventState({...state,originalAttachmentDiagnosis:diagnosis},secret);
 write(STATE,JSON.stringify(next,null,2)+'\n','utf8');
 // Never output pointers, filenames, URLs, hashes or contents.
 return summary(diagnosis);
}
async function publish({runId,secret,token,channelId,roleSecret,transport=fetch,read=fs.readFileSync}){
 if(!RUN.test(runId||'')||!ID.test(channelId||''))fail();
 const state=stateFromDisk(secret,read),d=validateDiagnosis(state.originalAttachmentDiagnosis);
 if(d.backupRunId!==runId)fail();
 const dashboard=JSON.parse(read(DASH,'utf8')),pointer=dashboard?.eventOperationsPointer;
 // Hard stop if the approved fixed message is missing or pointer is invalid.
 // Even the existing delivery helper cannot create a new message here.
 if(!pointer)fail();
 const messageId=open(pointer,channelId,secret),target='/channels/'+channelId+'/messages/'+messageId;
 const api=client({token,transport}),bot=await api.get('/users/@me');
 if(!ID.test(bot?.id||'')||bot.bot!==true)fail();
 let patches=0;
 const get=async(route,options={})=>{
  if((options.method??'GET')==='GET')return api.get(route);
  if(options.method!=='PATCH'||route!==target||patches!==0)fail();
  patches++;
  const response=await transport('https://discord.com/api/v10'+route,{method:'PATCH',redirect:'error',
   headers:{Authorization:'Bot '+token,'Content-Type':'application/json'},body:JSON.stringify(options.body),signal:AbortSignal.timeout(20000)});
  if(!response?.ok||response.status!==200)fail();
  return response.json();
 };
 const result=await syncPrivateReview({get,channelId,botId:bot.id,guildId:GUILD,roleSecret,token,secret,pointer,
  embed:buildEventPrivateReviewEmbed(state,secret),transport});
 if(result.status!=='verified'||patches!==1)fail();
 // The existing sync checks exact owner-bot content after PATCH. Also repeat
 // the approved-channel permission audit; no second write or fallback.
 const roles=roleIdsFromSecret(roleSecret);
 await preflight({token,channelId,staffRoleIds:roles,transport});
 if(!eventLeadershipPublicationAllowed(await inspectEventOperationsAccess({get,guildId:GUILD,botId:bot.id,channelId,approvedRoleIds:roles})))fail();
 return {identified:d.rows.length,patched:1,created:0};
}
async function main(){
 const [mode,runId]=process.argv.slice(2),secret=process.env.EVENT_LEADERSHIP_STATE_KEY,token=process.env.DISCORD_BOT_TOKEN;
 if(typeof secret!=='string'||Buffer.byteLength(secret)<32)fail();
 if(mode==='capture'){
  const result=await capture({runId,secret,token,backupChannel:process.env.DISCORD_SYSTEM_BACKUP_CHANNEL_ID});
  console.log('EVENT_ATTACHMENT_DIAGNOSIS_CAPTURED '+Object.entries(result).map(([k,v])=>k+'='+v).join(' '));
 }else if(mode==='publish'){
  const result=await publish({runId,secret,token,channelId:process.env.KINGS_EVENT_REVIEW_DISCORD_CHANNEL_ID,roleSecret:process.env.KINGS_EVENT_REVIEW_DISCORD_ROLE_IDS});
  console.log('EVENT_ATTACHMENT_DIAGNOSIS_PRIVATE_READBACK_VERIFIED '+Object.entries(result).map(([k,v])=>k+'='+v).join(' '));
 }else fail();
}
if(require.main===module)main().catch(()=>{console.error('EVENT_ATTACHMENT_DIAGNOSIS_UNVERIFIED');process.exitCode=1;});
module.exports={stateFromDisk,capture,publish};
