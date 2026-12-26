'use strict';
// Independent GET-only proof for CURRENT Event dashboard projections.
// A separately labelled private-only observation must never be treated as
// full source-to-dashboard acceptance.
// Never process commands, publish, alter roles, or log private source data.
const fs=require('node:fs');
const path=require('node:path');
const {decryptEventState}=require('./event-leadership-state');
const {trustedInvitationObservation}=require('./event-invitation-tracker-source');
const {trustedEventObservation}=require('./event-leadership-observation');
const {buildEventEmbed,buildEventPrivateReviewEmbed}=require('./event-leadership-dashboard-embed');
const {readLive}=require('./event-live-planning');
const {verifyStoredPrivateReview}=require('./event-operations-dashboard-delivery');
const {GUILD,roleIdsFromSecret}=require('./event-operations-discord-review-source');
const {inspectEventOperationsAccess,eventLeadershipPublicationAllowed}=require('./kings-staff-access-review');
const ROOT=__dirname;
const EVENT=path.join(ROOT,'data/event-leadership-report-state.json');
const DASH=path.join(ROOT,'data/leadership-dashboard-state.json');
const CHANNEL='1551675735633297418';
const API='https://discord.com/api/v10';
const ID=/^\d{17,22}$/;
const TITLE='📅 Kings Event Leadership Dashboard';
const FIELD='📝 Event Operations — Manual Staff Progress';
const INVITATION_FIELD='✉️ Invitation Tracker — Source Review';
// Diagnostic labels are fixed, non-sensitive. Never expose decrypted Event
// records, Discord payloads, private message IDs or API error bodies in Actions.
const SAFE_REASONS=new Set([
  'CONFIG_UNVERIFIED','ENCRYPTED_SOURCE_UNVERIFIED',
  'FRESH_EVENT_SOURCE_UNVERIFIED','FRESH_INVITATION_SOURCE_UNVERIFIED',
  'DASHBOARD_POINTER_UNVERIFIED','DISCORD_GET_UNVERIFIED',
  'BOT_OR_MESSAGE_UNVERIFIED','STAFF_FIELD_MISMATCH',
  'INVITATION_FIELD_MISMATCH','PERIOD_FIELD_MISMATCH','REPAIR_FIELD_MISMATCH',
  'DASHBOARD_PROJECTION_UNVERIFIED','DASHBOARD_LAYOUT_MISMATCH','OVERVIEW_FIELD_MISMATCH','PRIVATE_REVIEW_ACCESS_UNVERIFIED','PRIVATE_REVIEW_READBACK_UNVERIFIED','UNVERIFIED'
]);
function fail(reason='UNVERIFIED'){
  const error=Error('Kings private Event dashboard delivery unverified');
  error.publicReason=SAFE_REASONS.has(reason)?reason:'UNVERIFIED';
  throw error;
}
async function run({env=process.env,read=fs.readFileSync,
  transport=fetch,nowMs=Date.now(),scope='full'}={}){
  if(!['full','private-only'].includes(scope)||!Number.isSafeInteger(nowMs)||nowMs<=0||
     typeof env.DISCORD_BOT_TOKEN!=='string'||!env.DISCORD_BOT_TOKEN||
     typeof env.DRIVER_STATE_KEY!=='string'||
     Buffer.byteLength(env.DRIVER_STATE_KEY,'utf8')<32||
     typeof transport!=='function')fail('CONFIG_UNVERIFIED');
  let privateState;
  try {
    const encoded=JSON.parse(read(EVENT,'utf8'));
    if(encoded?.encrypted!==true||encoded?.algorithm!=='aes-256-gcm')
      fail('ENCRYPTED_SOURCE_UNVERIFIED');
    privateState=decryptEventState(encoded,env.DRIVER_STATE_KEY);
  }catch{fail('ENCRYPTED_SOURCE_UNVERIFIED');}
  const live=scope==='full'?readLive(env.DRIVER_STATE_KEY,nowMs,read):null;
  // Ordinary scheduled delivery verification can correctly prove that an
  // "Unavailable" embed matches its source. That alone is not source
  // acceptance. Only the manually requested integrated proof requires both
  // genuine source observations to be fresh and the Forum tags reconciled.
  if(env.KINGS_EVENT_READBACK_REQUIRE_FRESH_SOURCE==='true'){
    const event=trustedEventObservation(privateState.eventSourceObservation,nowMs);
    const invites=trustedInvitationObservation(
      privateState.invitationSourceObservation,nowMs);
    if(!event)fail('FRESH_EVENT_SOURCE_UNVERIFIED');
    if(!invites||invites.tagSchemaVerified!==true||
       (live?.version===3&&live.invitation?.observation?.tagSchemaVerified!==true))
      fail('FRESH_INVITATION_SOURCE_UNVERIFIED');
  }
  let messageId,dash;
  try {dash=JSON.parse(read(DASH,'utf8'));messageId=dash?.messageIds?.event;}
  catch{fail('DASHBOARD_POINTER_UNVERIFIED');}
  if(scope==='full'&&!ID.test(messageId))fail('DASHBOARD_POINTER_UNVERIFIED');
  const get=async route=>{
    let response;
    try{
      response=await transport(API+route,{
        method:'GET',redirect:'error',
        headers:{Authorization:'Bot '+env.DISCORD_BOT_TOKEN},
        signal:AbortSignal.timeout(15000)
      });
      if(!response?.ok)fail();
      const body=await response.text();
      // Guild access verification may page up to 1000 member metadata
      // records. Keep bounded responses and never print them.
      const limit=route.startsWith('/guilds/')?4_000_000:120000;
      if(typeof body!=='string'||body.length>limit)fail();
      return JSON.parse(body);
    }catch{fail('DISCORD_GET_UNVERIFIED')}
  };
  const verifyPrivate=async(botId)=>{
    try{
      return await verifyStoredPrivateReview({get,
        channelId:env.KINGS_EVENT_REVIEW_DISCORD_CHANNEL_ID,botId,
        secret:env.DRIVER_STATE_KEY,pointer:dash.eventOperationsPointer,
        embed:buildEventPrivateReviewEmbed(privateState,env.DRIVER_STATE_KEY,nowMs),nowMs});
    }catch{fail('PRIVATE_REVIEW_READBACK_UNVERIFIED');}
  };
  if(scope==='private-only'){
    // This mode is a separate post-persistence diagnostic, not a bypass of
    // the full team acceptance gate. Re-check the exact restricted role
    // policy and complete viewer inventory before reading the message.
    const channelId=env.KINGS_EVENT_REVIEW_DISCORD_CHANNEL_ID;
    let approvedRoleIds;
    try{
      if(!ID.test(String(channelId||''))||channelId===CHANNEL)fail();
      approvedRoleIds=roleIdsFromSecret(env.KINGS_EVENT_REVIEW_DISCORD_ROLE_IDS);
    }catch{fail('PRIVATE_REVIEW_ACCESS_UNVERIFIED');}
    const bot=await get('/users/@me');
    if(!ID.test(String(bot?.id||''))||bot.bot!==true)fail('BOT_OR_MESSAGE_UNVERIFIED');
    const access=await inspectEventOperationsAccess({get,guildId:GUILD,botId:bot.id,channelId,approvedRoleIds});
    if(!eventLeadershipPublicationAllowed(access))fail('PRIVATE_REVIEW_ACCESS_UNVERIFIED');
    if(await verifyPrivate(bot.id)!==true)fail('PRIVATE_REVIEW_READBACK_UNVERIFIED');
    return Object.freeze({status:'PRIVATE_REVIEW_ONLY_VERIFIED',readOnlyDiscord:true,
      encryptedSource:true,fullDashboardVerified:false,privateReviewDashboardVerified:true,
      privateReviewAccessVerified:true,staffCommandsExecuted:0,discordWrites:0,
      originalStaffApprovalsVerified:false,bookingsCreated:0});
  }
  const [bot,message]=await Promise.all([
    get('/users/@me'),
    get('/channels/'+CHANNEL+'/messages/'+messageId)
  ]);
  if(!ID.test(String(bot?.id||''))||bot.bot!==true||
     String(message?.id)!==messageId||
     String(message?.channel_id)!==CHANNEL||
     String(message?.author?.id||'')!==bot.id||
     !Array.isArray(message?.embeds)||message.embeds.length!==1||
     message.embeds[0]?.title!==TITLE||
     !Array.isArray(message.embeds[0]?.fields))fail('BOT_OR_MESSAGE_UNVERIFIED');
  // Match the exact budget-fitted projection, not a second hand-maintained
  // subset of fields. Compare every field in order, including the aggregate review status,
  // warnings, repair links, review guidance and both period reports. A display
  // timestamp is generated at publication time, so it is not compared to now.
  let expected;
  try {expected=buildEventEmbed(privateState,env.DRIVER_STATE_KEY,nowMs,live);}
  catch{fail('DASHBOARD_PROJECTION_UNVERIFIED');}
  const actual=message.embeds[0];
  if(actual.description!==expected.description||actual.color!==expected.color||
     actual.footer?.text!==expected.footer.text)
    fail('DASHBOARD_LAYOUT_MISMATCH');
  const reason=name=>{
    if(name===FIELD)return 'STAFF_FIELD_MISMATCH';
    if(name===INVITATION_FIELD)return 'INVITATION_FIELD_MISMATCH';
    if(name==='🟣 Last Completed Week'||name==='👑 Last Completed Month')return 'PERIOD_FIELD_MISMATCH';
    if(name.startsWith('🔧 '))return 'REPAIR_FIELD_MISMATCH';
    return 'OVERVIEW_FIELD_MISMATCH';
  };
  // Check each field's existence/uniqueness before order, to retain a
  // privacy-safe diagnostic for missing or duplicate protected fields.
  for(const field of expected.fields){
    const matches=actual.fields.filter(row=>row?.name===field.name);
    if(matches.length!==1||matches[0].value!==field.value||
       Boolean(matches[0].inline)!==Boolean(field.inline))fail(reason(field.name));
  }
  if(actual.fields.length!==expected.fields.length||
     expected.fields.some((row,i)=>actual.fields[i]?.name!==row.name))
    fail('DASHBOARD_LAYOUT_MISMATCH');
  let privateReviewDashboardVerified=false;
  if(env.KINGS_EVENT_READBACK_REQUIRE_PRIVATE_REVIEW==='true'){
    privateReviewDashboardVerified=await verifyPrivate(bot.id);
    if(privateReviewDashboardVerified!==true)fail('PRIVATE_REVIEW_READBACK_UNVERIFIED');
  }
  return Object.freeze({status:'VERIFIED',readOnlyDiscord:true,
    encryptedSource:true,fullDashboardVerified:true,privateReviewDashboardVerified,staffCommandsExecuted:0,discordWrites:0,
    originalStaffApprovalsVerified:false,bookingsCreated:0});
}
async function main(argv=process.argv.slice(2)){
  try{
    if(argv.length>1||(argv.length===1&&argv[0]!=='--private-only'))fail('CONFIG_UNVERIFIED');
    const result=await run({scope:argv.length?'private-only':'full'});
    if(result.status==='PRIVATE_REVIEW_ONLY_VERIFIED'){
      console.log('Kings Event restricted review readback: PRIVATE_REVIEW_ONLY_VERIFIED (exact stored owner-bot message and current restricted role access; operational dashboard not verified; no new Staff action claimed).');
      return;
    }
    console.log('Kings Event Staff review-to-dashboard: '+result.status+
      ' (entire operational dashboard projection and stored bot message; '+
      (result.privateReviewDashboardVerified?'separate restricted review message also verified':'restricted review message not checked in this run')+'; no new Staff action claimed).');
  }catch(error){
    const reason=SAFE_REASONS.has(error?.publicReason)?
      error.publicReason:'UNVERIFIED';
    console.error('Kings Event Staff review-to-dashboard: UNVERIFIED ('+
      reason+')');
    process.exitCode=1;
  }
}
if(require.main===module)main();
module.exports={run,main,FIELD,INVITATION_FIELD,TITLE,CHANNEL};
