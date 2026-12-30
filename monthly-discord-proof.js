'use strict';
// Bounded GET-only scan shared by the publisher and independent verifier.
// No private data or message bodies are persisted by this module.
const crypto=require('node:crypto');
const ID=/^\d{17,22}$/;
const time=value=>typeof value==='string'?Date.parse(value):NaN;
const hash=value=>crypto.createHash('sha256').update(value,'utf8').digest('hex');
const marker=period=>'Kings Logistics — '+period.label+' Monthly Report';
function matches(message,period,webhookId){
 return String(message?.webhook_id||'')===webhookId&&typeof message.content==='string'&&
  message.content.includes(marker(period))&&!message.content.includes('PREVIEW');
}
async function scanMonthlyHistory(get,channelId,webhookId,period,maxPages=60){
 if(!ID.test(channelId)||!ID.test(webhookId)||!Number.isFinite(period.start?.getTime()))
  throw Error('Monthly Report history target invalid.');
 let before='',lastTime=Infinity;
 const found=[];
 for(let n=0;n<maxPages;n++){
  const page=await get('/channels/'+channelId+'/messages?limit=100'+(before?'&before='+before:''));
  if(!Array.isArray(page)||page.length>100)throw Error('Monthly Report history unavailable.');
  for(const m of page){
   const id=String(m?.id||''),at=time(m?.timestamp);
   if(!ID.test(id)||String(m?.channel_id||'')!==channelId||!Number.isFinite(at)||at>lastTime||
      (before&&BigInt(id)>=BigInt(before)))throw Error('Monthly Report history cursor, time or identity unverified.');
   before=id;lastTime=at;
   if(matches(m,period,webhookId))found.push(m);
  }
  if(page.length<100||lastTime<period.start.getTime())return found;
 }
 throw Error('Monthly Report history does not cover target month; uniqueness unverified.');
}
function makeMonthlyReceipt(message,period,webhookId){
 if(!matches(message,period,webhookId)||!ID.test(String(message.id||''))||
    !ID.test(String(message.channel_id||''))||!Number.isFinite(time(message.timestamp))||
    time(message.timestamp)<period.end.getTime())
  throw Error('Monthly Report original publication receipt unverified.');
 return {version:1,webhookId,postedAt:new Date(message.timestamp).toISOString(),contentSha256:hash(message.content)};
}
function checkMonthlyReceipt(message,entry,webhookId){
 const receipt=entry?.publicationReceipt;
 if(!receipt||receipt.version!==1||!ID.test(String(receipt.webhookId||''))||
    receipt.webhookId!==webhookId||!Number.isFinite(time(receipt.postedAt))||
    time(entry.publishedAt)!==time(receipt.postedAt)||!(/^[a-f0-9]{64}$/).test(String(receipt.contentSha256||'')))
  return 'monthly-publication-receipt-invalid';
 if(String(message?.id||'')!==String(entry.discordMessageId)||
    String(message?.channel_id||'')!==String(entry.discordChannelId)||
    String(message?.webhook_id||'')!==webhookId||time(message?.timestamp)!==time(receipt.postedAt)||
    typeof message.content!=='string'||hash(message.content)!==receipt.contentSha256)
  return 'monthly-publication-receipt-mismatch';
 return null;
}
module.exports={scanMonthlyHistory,makeMonthlyReceipt,checkMonthlyReceipt};
