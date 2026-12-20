'use strict';
// Shared, bounded Discord history and exact message readback. No background
// task or state store: existing workflows remain the single publishers.
const {createHash}=require('node:crypto');
const {brandMessageContent}=require('./kings-branding');
const {explicitIds}=require('./convoy-center-source');
const ID=/^\d+$/;
function owned(message,channelId,botId){
  return ID.test(String(message?.id||''))&&String(message.channel_id)===String(channelId)&&
    message.author?.id===botId&&message.author?.bot===true&&!message.webhook_id;
}
async function scanHistory(discord,channelId,maxPages=10){
  const history=[];
  let before=null;
  for(let page=0;page<maxPages;page++){
    const query=new URLSearchParams({limit:'100'});
    if(before)query.set('before',before);
    const rows=await discord('/channels/'+channelId+'/messages?'+query.toString());
    if(!Array.isArray(rows)||rows.length>100)throw Error('ANNOUNCEMENT_HISTORY_UNVERIFIED');
    let prior=before;
    for(const row of rows){
      const id=String(row?.id||'');
      if(!ID.test(id)||(prior!==null&&BigInt(id)>=BigInt(prior))||
         String(row.channel_id)!==String(channelId))throw Error('ANNOUNCEMENT_HISTORY_UNVERIFIED');
      prior=id;history.push(row);
    }
    if(rows.length<100)return history;
    before=prior;
  }
  throw Error('ANNOUNCEMENT_HISTORY_UNVERIFIED');
}
function uniqueMatches(rows,channelId,botId,predicate){
  // A marker authored by another user cannot prove or block a bot delivery.
  // An apparent sender with ambiguous ownership must fail closed.
  const matches=rows.filter(m=>m.author?.id===botId&&predicate(m));
  if(matches.some(m=>!owned(m,channelId,botId)))throw Error('ANNOUNCEMENT_HISTORY_UNVERIFIED');
  return matches;
}
function nonceFor(channelId,key){
  return {nonce:createHash('sha256').update('kings-convoy:'+channelId+':'+key).digest('hex').slice(0,24),enforce_nonce:true};
}
async function readStored(discord,channelId,botId,id){
  if(!ID.test(String(id||'')))throw Error('ANNOUNCEMENT_DELIVERY_UNVERIFIED');
  const msg=await discord('/channels/'+channelId+'/messages/'+id);
  if(!owned(msg,channelId,botId)||String(msg.id)!==String(id))throw Error('ANNOUNCEMENT_DELIVERY_UNVERIFIED');
  return msg;
}
async function verifyStored(discord,channelId,botId,id,content,check=()=>true){
  const msg=await readStored(discord,channelId,botId,id);
  if(msg.content!==brandMessageContent(content)||!check(msg))throw Error('ANNOUNCEMENT_DELIVERY_UNVERIFIED');
  return msg;
}
function sourceEventId(messages,threadName=''){
  const human=(messages||[]).filter(m=>m.author&&!m.author.bot&&!m.webhook_id);
  const declared=[...new Set(human.flatMap(m=>explicitIds(m.content)))];
  const fallback=[...new Set([threadName,...human.map(m=>m.content||'')].flatMap(t=>
    [...String(t).matchAll(/https?:\/\/(?:www\.)?truckersmp\.com\/events\/(\d+)(?!\d)/gi)].map(m=>m[1])))];
  const ids=declared.length?declared:fallback;
  if(ids.length>1)throw Error('SOURCE_EVENT_ID_CONFLICT');
  return ids[0]||null;
}
function publicCancelled(event){
  const raw=event?.status;
  const status=String(typeof raw==='object'&&raw?(raw.name||raw.status||raw.key||''):(raw||'')).trim();
  return event?.cancelled===true||event?.canceled===true||/^(cancelled|canceled)$/i.test(status);
}
module.exports={owned,scanHistory,uniqueMatches,nonceFor,readStored,verifyStored,sourceEventId,publicCancelled};
