'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');

const GUILD='1114967437788577792';
const CHANNEL='1394466082064171020';
const json=v=>new Response(JSON.stringify(v));
const thread=(id,day)=>({
  id:String(id),parent_id:CHANNEL,
  thread_metadata:{archived:true,
    archive_timestamp:new Date(Date.UTC(2026,10,day)).toISOString()}
});

function fixture({active=[],pages=[]}={}){
  let request=0;
  const s=sandbox('legacy-convoy-import.js',{env:{LEGACY_PRIVATE_STATE_KEY:'x'.repeat(32)},fetch:async url=>{
    const route=new URL(url).pathname;
    if(route.endsWith('/guilds/'+GUILD+'/threads/active'))
      return json({threads:active});
    if(route.endsWith('/channels/'+CHANNEL+'/threads/archived/public')){
      const value=pages[request++];
      if(!value)throw Error('Unexpected extra archive request');
      return json(value);
    }
    throw Error('Unexpected fixture endpoint');
  }});
  return {s,requests:()=>request};
}

test('fully paginated original Legacy source preserves active and archived records',async()=>{
  const first=thread('900000000000000101',26),older=thread('900000000000000102',25);
  const x=fixture({active:[{
    id:'900000000000000103',parent_id:CHANNEL,thread_metadata:{archived:false}
  }],pages:[
    {threads:[first],has_more:true},{threads:[older],has_more:false}
  ]});
  const result=await x.s.run("forumThreads('"+CHANNEL+"')");
  assert.equal(result.length,3);
  assert.equal(x.requests(),2);
  assert.ok([...x.s.files.keys()].every(k=>!k.startsWith('data/')));
});

test('more archived pages with an empty batch is not certified as complete',async()=>{
 const x=fixture({pages:[{threads:[],has_more:true}]});
 await assert.rejects(x.s.run("forumThreads('"+CHANNEL+"')"),/LEGACY_ARCHIVE_PAGE_INCOMPLETE/);
 assert.equal(x.s.files.size,0);
});

test('missing has_more must not be interpreted as a completed archive',async()=>{
 const x=fixture({pages:[{threads:[thread('900000000000000101',26)]}]});
 await assert.rejects(x.s.run("forumThreads('"+CHANNEL+"')"),/LEGACY_ARCHIVE_PAGE_INCOMPLETE/);
});

test('duplicate thread identity on a second archive page fails closed',async()=>{
 const item=thread('900000000000000101',26);
 const x=fixture({pages:[
   {threads:[item],has_more:true},
   {threads:[{...item,thread_metadata:{archived:true,
     archive_timestamp:new Date(Date.UTC(2026,10,25)).toISOString()}}],has_more:false}
 ]});
 await assert.rejects(x.s.run("forumThreads('"+CHANNEL+"')"),/LEGACY_ARCHIVE_PAGE_INCOMPLETE/);
});

test('non-decreasing archived pagination cursor must not become zero missing events',async()=>{
 const old=thread('900000000000000101',26);
 const same=thread('900000000000000102',27);
 const x=fixture({pages:[
  {threads:[old],has_more:true},{threads:[same],has_more:false}
 ]});
 await assert.rejects(x.s.run("forumThreads('"+CHANNEL+"')"),/LEGACY_ARCHIVE_PAGE_INCOMPLETE/);
});

test('twenty full archive pages with has_more true are explicitly inconclusive',async()=>{
 const pages=Array.from({length:20},(_,i)=>({
  threads:[thread((900000000000000200n+BigInt(i)).toString(),20-i)],
  has_more:true
 }));
 const x=fixture({pages});
 await assert.rejects(x.s.run("forumThreads('"+CHANNEL+"')"),/LEGACY_ARCHIVE_PAGE_INCOMPLETE/);
 assert.equal(x.requests(),20);
});

test('unavailable active source fails before importing possibly partial Legacy dates',async()=>{
 const s=sandbox('legacy-convoy-import.js',{env:{LEGACY_PRIVATE_STATE_KEY:'x'.repeat(32)},fetch:async url=>{
   if(url.includes('/threads/active'))return json({threads:null});
   throw Error('unexpected request');
 }});
 await assert.rejects(s.run("forumThreads('"+CHANNEL+"')"),/LEGACY_ACTIVE_SOURCE_INCOMPLETE/);
 assert.equal(s.files.size,0);
});

test('invalid source-thread UTC dates cannot become scheduled Legacy convoy claims',()=>{
 const s=fixture().s;
 assert.equal(s.run("parseThreadDate('31 November convoy',{year:2026,month:11})"),null);
 assert.equal(s.run("parseThreadDate('30 February convoy',{year:2027,month:2})"),null);
 assert.equal(s.run("parseThreadDate('30 November convoy',{year:2026,month:11})"),'2026-11-30');
 assert.equal(s.run("parseThreadDate('29 February convoy',{year:2028,month:2})"),'2028-02-29');
});
