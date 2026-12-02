'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {publicationRef,publishDriverBatch,readPublicationWindow}=require('../driver-publication-proof');
const now=Date.parse('2026-12-02T09:00:00Z'),at=new Date(now-60000).toISOString();
const snow=ms=>String((BigInt(ms)-1420070400000n)<<22n);
const member='123456789012345678',webhookId='123456789012345679',channelId='123456789012345680';
const publisher={webhookId,channelId,url:'https://discord.com/api/webhooks/'+webhookId+'/fake'};
const key='x'.repeat(32);
const type='joined',title='👑 Welcome to the Kings Family!';
const event={type,memberId:member,payload:{content:'<@'+member+'>',embeds:[{title,footer:{text:'Kings Logistics • Driver Update'}}]}};
const old={id:snow(now-120000),channel_id:channelId,webhook_id:webhookId,content:'old',embeds:[]};
function fixture({badReadback=false,ambiguous=false}={}){
 const messages=[old],posts=[];
 const getDiscord=async path=>{
   if(path.includes('?'))return messages;
   const m=messages.find(x=>x.id===path.split('/').at(-1));
   return badReadback?{...m,content:'different'}:m;
 };
 const send=async payload=>{
   posts.push(payload);
   const m={id:snow(now-1000),channel_id:channelId,webhook_id:webhookId,content:payload.content,embeds:payload.embeds};
   messages.unshift(m);
   return m;
 };
 if(ambiguous)messages.unshift({...old,id:snow(now-1000),content:event.payload.content,embeds:event.payload.embeds});
 return {messages,posts,getDiscord,send};
}
const args=f=>({events:[event],key,baselineAt:at,publisher,getDiscord:f.getDiscord,send:f.send,now});
test('Driver publication HMAC is stable across retries and distinct for later events',()=>{
 const ref=publicationRef({key,baselineAt:at,type,memberId:member});
 assert.match(ref,/^[a-f0-9]{24}$/);
 assert.equal(ref,publicationRef({key,baselineAt:at,type,memberId:member}));
 assert.notEqual(ref,publicationRef({key,baselineAt:at,type:'departed',memberId:member}));
 assert.notEqual(ref,publicationRef({key,baselineAt:new Date(now).toISOString(),type,memberId:member}));
 assert.ok(!ref.includes(member));
});
test('a failed Git persistence retry rediscovers the same owned message instead of duplicate POST',async()=>{
 const f=fixture();
 const first=await publishDriverBatch(args(f));
 const second=await publishDriverBatch(args(f));
 assert.equal(f.posts.length,1);assert.deepEqual(first,second);
 assert.equal(first[0].messageId,snow(now-1000));
});
test('failed readback leaves delivery unconfirmed; retry reconciles without resending',async()=>{
 const f=fixture({badReadback:true});
 await assert.rejects(publishDriverBatch(args(f)),/readback/);
 assert.equal(f.posts.length,1);
 const good=async path=>path.includes('?')?f.messages:f.messages.find(x=>x.id===path.split('/').at(-1));
 await publishDriverBatch({...args(f),getDiscord:good});
 assert.equal(f.posts.length,1);
});
test('possible previously delivered untagged legacy update fails closed',async()=>{
 const f=fixture({ambiguous:true});
 await assert.rejects(publishDriverBatch(args(f)),/legacy Driver publication/);
 assert.equal(f.posts.length,0);
});
test('missing or ambiguous history blocks publication',async()=>{
 await assert.rejects(readPublicationWindow(async()=>[],channelId,at,now),/history unavailable/);
 await assert.rejects(readPublicationWindow(async()=>[old,old],channelId,at,now),/ambiguous/);
});
