'use strict';
const crypto=require('node:crypto');
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('./driver-register-completeness');
const {loadRegister,MAX_MESSAGES,validateRegisterPage}=require('./driver-loyalty-register');
const {verifyReviewDestination}=require('./driver-loyalty-review');
const {returnRequest}=require('./driver-private-register-request');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {resolveDriverMembershipRoles}=require('./driver-welcome-register-review');
const {fetchRoleAuditWindow}=require('./driver-discord-role-evidence');
const {LOOKBACK}=require('./driver-loyalty-return-evidence');
const {basePermissions,effectiveChannelPermissions}=require('./discord-permission-audit');
const {advanceCheckpoint,validateCheckpoint,summarizeCheckpoint}=require('./driver-membership-checkpoint');
const ID=/^[1-9]\d{16,19}$/;
const MARKER='KINGS_DRIVER_MEMBERSHIP_HISTORY_V1';
const FILE='kings-membership-history.enc';
const LIMIT=2*1024*1024;
const GUILD='/guilds/'+GUILD_ID,CHANNEL='/channels/'+REGISTER_CHANNEL_ID,ROUTE=CHANNEL+'/messages';
const CONTEXT=MARKER+':'+GUILD_ID+':'+REGISTER_CHANNEL_ID;
function keyOf(secret){
  if(typeof secret!=='string'||secret.length<32)throw Error('Private membership encryption key unavailable.');
  return crypto.createHmac('sha256',secret).update(CONTEXT).digest();
}
function encrypt(state,secret){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',keyOf(secret),iv);
  cipher.setAAD(Buffer.from(CONTEXT));
  const result=Buffer.concat([iv,cipher.update(JSON.stringify(state),'utf8'),cipher.final(),cipher.getAuthTag()]);
  if(result.length>LIMIT)throw Error('Private membership history capacity exceeded.');
  return result;
}
function decrypt(bytes,secret){
  if(!Buffer.isBuffer(bytes)||bytes.length<29||bytes.length>LIMIT)throw Error('Private checkpoint attachment invalid.');
  const decipher=crypto.createDecipheriv('aes-256-gcm',keyOf(secret),bytes.subarray(0,12));
  decipher.setAAD(Buffer.from(CONTEXT));decipher.setAuthTag(bytes.subarray(-16));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString('utf8'));
}
function owned(message,botId){
  const a=message?.attachments?.[0];
  return ID.test(message?.id)&&message.author?.id===botId&&message.author.bot===true&&
    message.channel_id===REGISTER_CHANNEL_ID&&message.type===0&&!message.webhook_id&&
    message.content===MARKER&&Array.isArray(message.embeds)&&!message.embeds.length&&
    message.attachments?.length===1&&ID.test(a?.id)&&a.filename===FILE&&
    Number.isSafeInteger(a.size)&&a.size>=29&&a.size<=LIMIT;
}
async function findCheckpoint(get,botId){
  let before='',found=null,scanned=0;
  for(let page=0;page<MAX_MESSAGES/100;page++){
    const q=new URLSearchParams({limit:'100'});if(before)q.set('before',before);
    const batch=await get(ROUTE+'?'+q);before=validateRegisterPage(batch,before);scanned+=batch.length;
    for(const message of batch){
      if(!String(message.content||'').includes('KINGS_DRIVER_MEMBERSHIP_HISTORY')&&
        !message.attachments?.some(a=>a.filename===FILE))continue;
      if(found||!owned(message,botId))throw Error('Private membership checkpoint ownership or uniqueness unverified.');
      found=message;
    }
    if(batch.length<100)return {message:found,scanned};
  }
  throw Error('Private membership checkpoint scan incomplete.');
}
async function download(message,transport){
  const a=message.attachments[0],url=new URL(a.url);
  if(url.protocol!=='https:'||!['cdn.discordapp.com','media.discordapp.net'].includes(url.hostname)||
    url.username||url.password||url.port||url.hash||
    url.pathname!=='/attachments/'+REGISTER_CHANNEL_ID+'/'+a.id+'/'+FILE)throw Error('Private attachment URL invalid.');
  const reply=await transport(url.href,{redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!reply?.ok||!reply.body)throw Error('Private checkpoint attachment unavailable.');
  const chunks=[];let size=0;
  for await(const chunk of reply.body){
    size+=chunk.length;
    if(size>a.size||size>LIMIT)throw Error('Private checkpoint attachment exceeds verified size.');
    chunks.push(Buffer.from(chunk));
  }
  if(size!==a.size)throw Error('Private checkpoint attachment size differs.');
  return Buffer.concat(chunks);
}
// Only a previously authenticated, unique checkpoint may authorize a live
// tenure plan. Project the complete current overlap in memory, without editing
// the checkpoint, so recent role changes are considered even between writes.
// The calling return reader has already verified the private channel/roster.
async function readVerifiedMembershipHistory({get,botId,secret,transport=fetch,roleId,records,members,audit,now}){
  keyOf(secret);
  const {message}=await findCheckpoint(get,botId);
  if(!message)throw Error('Verified private membership history unavailable.');
  const prior=validateCheckpoint(decrypt(await download(message,transport),secret),roleId,now);
  return advanceCheckpoint({prior,records,members,audit,roleId,now});
}
async function permissionScope(get){
  const [bot,roles,members,channel,guild]=await Promise.all([
    get('/users/@me'),get(GUILD+'/roles'),readCompleteGuildMembers(get,GUILD_ID),get(CHANNEL),get(GUILD)]);
  verifyReviewDestination({channel,roles,members,bot,ownerId:guild?.owner_id});
  const botMember=members.find(m=>m.user.id===bot.id);
  const base=basePermissions(GUILD_ID,botMember.roles,roles);
  const effective=effectiveChannelPermissions(channel,GUILD_ID,bot.id,botMember.roles,base);
  if(!(effective&(1n<<3n))&&!(effective&(1n<<15n)))throw Error('Private membership attachment permission unavailable.');
  return {bot,roles,members,roleId:resolveDriverMembershipRoles(roles).driverRole.id};
}
async function runMembershipCheckpoint({token=process.env.DISCORD_BOT_TOKEN,secret=process.env.DRIVER_STATE_KEY,
  mode='preview',authorization,transport=fetch,clock=()=>new Date(),onStage=()=>{}}={}){
  if(!['preview','initialize','update'].includes(mode)||(mode!=='preview'&&authorization!=='confirmed'))
    throw Error('Private membership checkpoint write not authorized.');
  onStage('encryption-key');keyOf(secret);
  onStage('private-permissions');
  const get=returnRequest({token,transport}),scope=await permissionScope(get);
  onStage('checkpoint-discovery');
  const {message,scanned}=await findCheckpoint(get,scope.bot.id);
  if(mode==='initialize'&&message)throw Error('Private membership checkpoint already exists; initialization refused.');
  const now=clock();
  onStage('checkpoint-decryption');
  const prior=message?validateCheckpoint(decrypt(await download(message,transport),secret),scope.roleId,now):null;
  onStage('original-register');
  const register=await loadRegister(get,GUILD_ID,scope.roles,scope.members,scope.bot.id,{channelId:REGISTER_CHANNEL_ID});
  if(!register.enabled||register.channelId!==REGISTER_CHANNEL_ID)throw Error('Private original register unavailable.');
  onStage('role-audit');
  const audit=await fetchRoleAuditWindow(get,GUILD_ID,{since:new Date(now.getTime()-LOOKBACK),maxPages:100});
  onStage('history-validation');
  const state=advanceCheckpoint({prior,records:register.records,members:scope.members,audit,roleId:scope.roleId,now});
  const result={mode,status:prior?'verified':'not-initialized',...summarizeCheckpoint(state),writes:0};
  if(mode==='preview')return result;
  if(mode==='update'&&!prior)throw Error('Private membership history missing; automatic initialization refused.');
  if(!prior&&scanned>=MAX_MESSAGES-1)throw Error('Private register capacity unavailable.');
  onStage('checkpoint-encryption');
  const bytes=encrypt(state,secret);
  // Recheck the approved private destination and the exact fixed message before
  // writing. Existing workflow concurrency ensures only one automated writer.
  onStage('pre-write-permissions');
  const current=await permissionScope(get);
  if(current.bot.id!==scope.bot.id||current.roleId!==scope.roleId)throw Error('Private membership scope changed.');
  onStage('pre-write-discovery');
  const latest=await findCheckpoint(get,current.bot.id);
  if(latest.message?.id!==message?.id||latest.message?.attachments?.[0]?.id!==message?.attachments?.[0]?.id)
    throw Error('Private membership checkpoint changed during reconciliation.');
  const form=new FormData();
  form.set('payload_json',JSON.stringify({content:MARKER,allowed_mentions:{parse:[]},attachments:[{id:0,filename:FILE}]}));
  form.append('files[0]',new Blob([bytes],{type:'application/octet-stream'}),FILE);
  onStage('checkpoint-write');
  const reply=await transport('https://discord.com/api/v10'+ROUTE+(message?'/'+message.id:''),{
    method:message?'PATCH':'POST',headers:{Authorization:'Bot '+token,'User-Agent':'Kings Private Membership History/1.0'},
    body:form,signal:AbortSignal.timeout(15000),redirect:'error'});
  if(!reply?.ok)throw Error('Private membership checkpoint write unconfirmed; re-read before retry.');
  const written=await reply.json();
  if(!owned(written,scope.bot.id)||(message&&written.id!==message.id))throw Error('Private checkpoint write identity unverified.');
  onStage('exact-readback');
  const readback=await get(ROUTE+'/'+written.id);
  if(!owned(readback,scope.bot.id)||readback.id!==written.id||
    readback.attachments[0].id!==written.attachments[0].id||
    !(await download(readback,transport)).equals(bytes))throw Error('Private checkpoint exact readback unverified.');
  return {...result,status:'verified',writes:1};
}
// Only fixed stage labels and exact allowlisted classifications reach CI.
function safeFailure(stage,error){
  const stages=new Set(['startup','encryption-key','private-permissions','checkpoint-discovery','checkpoint-decryption',
    'original-register','role-audit','history-validation','checkpoint-encryption','pre-write-permissions',
    'pre-write-discovery','checkpoint-write','exact-readback']);
  const known=new Map([
    ['Private membership attachment permission unavailable.','attach-files-required'],
    ['Private membership encryption key unavailable.','key-unavailable'],
    ['Private membership checkpoint audit overlap unverified.','audit-overlap'],
    ['Private membership checkpoint lost or conflicting overlapping audit evidence.','audit-evidence-conflict'],
    ['Original membership date conflicts with private history.','original-date-conflict'],
    ['Private membership checkpoint invalid or incomplete.','invalid-history-source'],
    ['Private membership history missing; automatic initialization refused.','initialization-required']
  ]);
  const modelReasons=new Set(['state-shape','row-shape','event-shape','observation-shape','source-shape','audit-window',
    'roster-shape','identity-shape','registered-bot-conflict','original-date','guild-join-date']);
  const modelReason=stage==='history-validation'&&error?.message==='Private membership checkpoint invalid or incomplete.'&&
    modelReasons.has(error.checkpointReason)?error.checkpointReason:null;
  return {stage:stages.has(stage)?stage:'unknown',reason:modelReason||known.get(error?.message)||'source-or-verification-failed'};
}
if(require.main===module){
  let stage='startup';
  runMembershipCheckpoint({mode:process.env.KINGS_MEMBERSHIP_HISTORY_MODE||'preview',
    authorization:process.env.KINGS_MEMBERSHIP_HISTORY_AUTHORIZATION,onStage:s=>{stage=s;}}).then(s=>{
    console.log('Private membership history: '+JSON.stringify(s)+'. No roles or original dates changed.');
  }).catch(error=>{
    console.error('Private membership history failed: '+JSON.stringify(safeFailure(stage,error))+'; personal details withheld.');
    process.exitCode=1;
  });
}
module.exports={encrypt,decrypt,findCheckpoint,download,runMembershipCheckpoint,readVerifiedMembershipHistory,safeFailure,MARKER,FILE};
