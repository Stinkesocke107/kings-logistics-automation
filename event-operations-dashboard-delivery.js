'use strict';
// Existing private #event-operations channel, one owner-bot message.
// IDs stored only as an authenticated encrypted pointer; logs fixed statuses.
const crypto=require('node:crypto');
const {inspectEventOperationsAccess,eventLeadershipPublicationAllowed}=require('./kings-staff-access-review');
const {roleIdsFromSecret,preflight}=require('./event-operations-discord-review-source');
const ID=/^\d{17,22}$/;
const TITLE='🔐 Kings Event Operations — Authorized Review';
const DOMAIN='kings-event-operations-dashboard-pointer-v1';
function fail(){throw Error('Event Operations fixed private message unverified');}
function key(secret){
  if(typeof secret!=='string'||Buffer.byteLength(secret,'utf8')<32)fail();
  return crypto.createHash('sha256').update(DOMAIN+'\0'+secret).digest();
}
function seal(channelId,messageId,secret){
  if(!ID.test(channelId)||!ID.test(messageId))fail();
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key(secret),iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify({channelId,messageId}),'utf8'),cipher.final()]);
  return {version:1,encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),
    authTag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
}
function open(pointer,channelId,secret){
  try{
    if(pointer?.version!==1||pointer.encrypted!==true||pointer.algorithm!=='aes-256-gcm')fail();
    const d=crypto.createDecipheriv('aes-256-gcm',key(secret),Buffer.from(pointer.iv,'base64'));
    d.setAuthTag(Buffer.from(pointer.authTag,'base64'));
    const value=JSON.parse(Buffer.concat([d.update(Buffer.from(pointer.ciphertext,'base64')),d.final()]).toString('utf8'));
    if(value.channelId!==channelId||!ID.test(value.messageId))fail();
    return value.messageId;
  }catch{fail();}
}
function owned(row,channelId,botId){
  return ID.test(String(row?.id||''))&&row.channel_id===channelId&&
    row.author?.id===botId&&row.author.bot===true&&!row.webhook_id&&
    row.embeds?.length===1&&row.embeds[0].title===TITLE;
}
function matches(row,embed,channelId,botId,id){
  const e=row?.embeds?.[0];
  return owned(row,channelId,botId)&&row.id===id&&e.description===embed.description&&
    e.color===embed.color&&e.footer?.text===embed.footer.text&&
    Array.isArray(e.fields)&&e.fields.length===embed.fields.length&&
    embed.fields.every((f,i)=>e.fields[i]?.name===f.name&&e.fields[i]?.value===f.value&&
      Boolean(e.fields[i]?.inline)===Boolean(f.inline))&&
    Date.parse(e.timestamp)===Date.parse(embed.timestamp);
}
async function discover(get,channelId,botId){
  let before=null,found=null;
  for(let page=0;page<50;page++){
    const rows=await get('/channels/'+channelId+'/messages?limit=100'+(before?'&before='+before:''));
    if(!Array.isArray(rows)||rows.length>100)fail();
    let previous=before;
    for(const row of rows){
      if(!ID.test(String(row?.id||''))||row.channel_id!==channelId||
        (previous&&BigInt(row.id)>=BigInt(previous)))fail();
      previous=row.id;
      if(owned(row,channelId,botId)){
        if(found)fail();
        found=row.id;
      }
    }
    if(rows.length<100)return found;
    if(!previous||previous===before)fail();
    before=previous;
  }
  fail(); // never create on uncertain history
}
async function syncPrivateReview({get,channelId,botId,guildId,roleSecret,token,secret,pointer,embed,transport=fetch}){
  if(typeof get!=='function'||!ID.test(String(channelId||''))||!ID.test(String(botId||''))||
    embed?.title!==TITLE)fail();
  const roles=roleIdsFromSecret(roleSecret);
  // Same existing immutable command allowlist and original channel preflight.
  await preflight({token,channelId,staffRoleIds:roles,transport});
  const access=await inspectEventOperationsAccess({get,guildId,botId,channelId,approvedRoleIds:roles});
  if(!eventLeadershipPublicationAllowed(access))return {status:'blocked',pointer};
  let id=pointer?open(pointer,channelId,secret):await discover(get,channelId,botId);
  const body={embeds:[embed],allowed_mentions:{parse:[]}};
  if(id){
    if(!owned(await get('/channels/'+channelId+'/messages/'+id),channelId,botId))fail();
    await get('/channels/'+channelId+'/messages/'+id,{method:'PATCH',body});
  }else{
    // CEO expressly approved one initial message; only after full history absence.
    const response=await get('/channels/'+channelId+'/messages',{method:'POST',body});
    id=String(response?.id||'');if(!ID.test(id))fail();
  }
  if(!matches(await get('/channels/'+channelId+'/messages/'+id),embed,channelId,botId,id))fail();
  return {status:'verified',pointer:pointer||seal(channelId,id,secret)};
}
async function verifyStoredPrivateReview({get,channelId,botId,secret,pointer,embed,nowMs=Date.now()}){
  const id=open(pointer,channelId,secret);
  const actual=await get('/channels/'+channelId+'/messages/'+id);
  const timestamp=actual?.embeds?.[0]?.timestamp;
  const at=Date.parse(timestamp);
  if(!Number.isFinite(at)||at>nowMs+300000||
    !matches(actual,{...embed,timestamp},channelId,botId,id))fail();
  return true;
}
module.exports={syncPrivateReview,verifyStoredPrivateReview,seal,open,discover,matches,TITLE};
