'use strict';
// A partial original forum scan must never be treated as a complete source.
const ID=/^\d{17,22}$/;
function fail(){throw Error('Convoy original source pagination incomplete or inconsistent');}
function validId(id){return typeof id==='string'&&ID.test(id);}
async function archivedThreads(get,forumId,maxPages=10){
  const all=[],seen=new Set();let before=null;
  for(let page=0;page<maxPages;page++){
    const query=new URLSearchParams({limit:'100'});
    if(before!==null)query.set('before',before);
    const data=await get('/channels/'+forumId+'/threads/archived/public?'+query);
    if(!Array.isArray(data?.threads)||data.threads.length>100||typeof data.has_more!=='boolean')fail();
    for(const thread of data.threads){
      if(!validId(thread?.id)||thread.parent_id!==forumId||seen.has(thread.id))fail();
      seen.add(thread.id);all.push(thread);
    }
    if(!data.has_more)return all;
    const next=data.threads.at(-1)?.thread_metadata?.archive_timestamp;
    if(typeof next!=='string'||!/(?:Z|[+-]\d{2}:\d{2})$/i.test(next)||
      !Number.isFinite(Date.parse(next))||(before!==null&&Date.parse(next)>=Date.parse(before)))fail();
    before=next;
  }
  fail();
}
function combineThreads(active,archived,forumId){
  if(!Array.isArray(active)||!Array.isArray(archived))fail();
  const byId=new Map();
  for(const thread of [...active,...archived]){
    if(thread?.parent_id!==forumId||!validId(thread.id)||byId.has(thread.id))fail();
    byId.set(thread.id,thread);
  }
  return byId;
}
async function threadMessages(get,threadId,maxPages=10){
  if(!validId(threadId))fail();
  const all=[];let before=null;
  for(let page=0;page<maxPages;page++){
    const query=new URLSearchParams({limit:'100'});
    if(before!==null)query.set('before',before);
    const messages=await get('/channels/'+threadId+'/messages?'+query);
    if(!Array.isArray(messages)||messages.length>100)fail();
    for(const message of messages){
      if(!validId(message?.id)||(before!==null&&BigInt(message.id)>=BigInt(before))||
        (message.channel_id!=null&&message.channel_id!==threadId))fail();
      before=message.id;
      all.push(message);
    }
    if(messages.length<100){
      if(!all.some(m=>m.id===threadId))fail();
      return all;
    }
  }
  fail();
}
module.exports={archivedThreads,combineThreads,threadMessages};
