'use strict';
// Public Changelog content only; no token, personal state or message body is
// persisted in the receipt. Legacy archive rows intentionally have no receipt.
const crypto=require('node:crypto');
const ID=/^\d{15,22}$/;
const RELEASE=/^S\d{2,3}-KL\d{2,4}$/;
const HEART='<:kings_heart:1500949819110326352>';
const digest=content=>crypto.createHash('sha256').update(content,'utf8').digest('hex');
function validDate(value){return typeof value==='string'&&Number.isFinite(Date.parse(value));}
function releaseMarker(id,index,total){return '-# Kings Logistics Changelog release '+id+' · '+index+'/'+total;}
function hasMarker(message,id,index,total){
 const expected=releaseMarker(id,index,total);
 return typeof message?.content==='string'&&message.content.split(/\r?\n/).some(line=>line===expected||line===expected+' '+HEART);
}
function safeMentions(message){
 return message?.mention_everyone===false&&Array.isArray(message.mentions)&&message.mentions.length===0&&
  Array.isArray(message.mention_roles)&&message.mention_roles.length===0;
}
function validateReceipt(release){
 const r=release?.publicationReceipt;
 if(!r||r.version!==1||r.releaseId!==release.id||!RELEASE.test(r.releaseId)||
   !ID.test(String(r.channelId||''))||!ID.test(String(r.webhookId||''))||
   !Number.isSafeInteger(release.discordMessageCount)||release.discordMessageCount<1||
   !Array.isArray(r.parts)||r.parts.length!==release.discordMessageCount||
   new Set(r.parts.map(p=>p?.messageId)).size!==r.parts.length||
   r.parts.some((p,i)=>!p||p.index!==i+1||typeof p.messageId!=='string'||!ID.test(p.messageId)||
    !validDate(p.postedAt)||typeof p.contentSha256!=='string'||!/^[a-f0-9]{64}$/.test(p.contentSha256))||
   !validDate(release.publishedAt)||Date.parse(release.publishedAt)!==Math.max(...r.parts.map(p=>Date.parse(p.postedAt))))
  throw Error('Changelog publication receipt invalid.');
 return r;
}
function checkReceiptMessage(message,release,part,receipt){
 if(String(message?.id||'')!==part.messageId||String(message?.channel_id||'')!==receipt.channelId||
  String(message?.webhook_id||'')!==receipt.webhookId||Date.parse(message?.timestamp||'')!==Date.parse(part.postedAt))
  return 'changelog-receipt-message-identity-mismatch';
 if(!hasMarker(message,release.id,part.index,release.discordMessageCount)||
  !safeMentions(message)||digest(message.content)!==part.contentSha256)
  return 'changelog-receipt-message-content-mismatch';
 return null;
}
function makeReceipt(id,channelId,webhookId,messages){
 if(!RELEASE.test(id)||!ID.test(String(channelId))||!ID.test(String(webhookId))||!Array.isArray(messages)||!messages.length)
  throw Error('Changelog publication receipt invalid.');
 const parts=messages.map((m,i)=>{
  if(!validDate(m?.timestamp)||!hasMarker(m,id,i+1,messages.length)||!safeMentions(m))
   throw Error('Changelog publication receipt readback unverified.');
  return {index:i+1,messageId:String(m.id),postedAt:new Date(m.timestamp).toISOString(),contentSha256:digest(m.content)};
 });
 const receipt={version:1,releaseId:id,channelId:String(channelId),webhookId:String(webhookId),parts};
 const release={id,discordMessageCount:parts.length,publishedAt:new Date(Math.max(...parts.map(p=>Date.parse(p.postedAt)))).toISOString(),publicationReceipt:receipt};
 validateReceipt(release);
 for(let i=0;i<parts.length;i++)if(checkReceiptMessage(messages[i],release,parts[i],receipt))
  throw Error('Changelog publication receipt readback unverified.');
 return release;
}
module.exports={releaseMarker,validateReceipt,checkReceiptMessage,makeReceipt};
