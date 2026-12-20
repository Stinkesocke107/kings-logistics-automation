'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {sandbox}=require('./sandbox.cjs');

const GUILD='1114967437788577792';
const FORUM='1506133821693755502';
const PUBLIC='1351613882791366838';
const INTERNAL='1550997669596631200';
const BOT='900000000000000100';
const T1='900000000000000101';
const T2='900000000000000102';
const NEXT='900000000000020000';
const json=v=>new Response(JSON.stringify(v));
const message=(id,internal=false,event='42',author=BOT)=>({
 id:String(id),channel_id:internal?INTERNAL:PUBLIC,author:{id:author,bot:author===BOT},
 content:(internal
  ?'🚛 **Kings Convoy Internal Announcement — 2 Hours**'
  :'📣 **Kings Convoy Announcement — 2 Hours**')+
   '\n🔗 **Event ID:** '+String.fromCharCode(96)+event+String.fromCharCode(96)
});

function fixture({publicPages=()=>[],internalPages=()=>[],sourceDuplicate=false}={}){
 const sent=[],updated=[],stored=new Map();
 const firstThread={id:T1,parent_id:FORUM,name:'PRIVATE ORIGINAL EVENT LABEL',
  thread_metadata:{archived:false,locked:false}};
 const secondThread={...firstThread,id:T2};
 const transport=async(url,options={})=>{
  const method=options.method||'GET';
  const path=new URL(url).pathname;
  const params=new URL(url).searchParams;
  if(path.endsWith('/users/@me'))return json({id:BOT,bot:true});
  if(path.endsWith('/channels/'+FORUM))return json({id:FORUM,guild_id:GUILD,type:15});
  if(path.endsWith('/channels/'+PUBLIC))return json({id:PUBLIC,guild_id:GUILD,type:0});
  if(path.endsWith('/channels/'+INTERNAL))return json({id:INTERNAL,guild_id:GUILD,type:0});
  if(path.endsWith('/guilds/'+GUILD+'/threads/active'))return json({
   threads:sourceDuplicate?[firstThread,secondThread]:[firstThread]
  });
  if(path.includes('/threads/archived/public'))return json({threads:[],has_more:false});
  if(path.endsWith('/channels/'+T1+'/messages')||
     path.endsWith('/channels/'+T2+'/messages'))return json([{
   id:'900000000000000103',channel_id:path.includes(T1)?T1:T2,author:{id:'900000000000000104',bot:false},
   content:'Event ID: 42\nKings Slot: Confirmed Slot 5',
   timestamp:new Date().toISOString(),attachments:[]
  }]);
  if(path.endsWith('/events/42'))return json({response:{
   id:42,name:'Convoy',meetup_at:new Date(Date.now()+30*60*1000).toISOString(),
   start_at:new Date(Date.now()+60*60*1000).toISOString(),
   server:'Simulation 1',departure:{city:'Berlin'},arrive:{city:'Prague'}
  }});
  if(path.endsWith('/channels/'+PUBLIC+'/messages')){
   if(method==='GET')return json(publicPages(params.get('before')));
   if(method==='POST'){sent.push({channel:'public',payload:options.body});const m={id:NEXT,channel_id:PUBLIC,author:{id:BOT,bot:true},...JSON.parse(options.body)};stored.set(PUBLIC,m);return json(m);}
  }
  if(path.endsWith('/channels/'+INTERNAL+'/messages')){
   if(method==='GET')return json(internalPages(params.get('before')));
   if(method==='POST'){sent.push({channel:'internal',payload:options.body});const m={id:NEXT,channel_id:INTERNAL,author:{id:BOT,bot:true},...JSON.parse(options.body)};stored.set(INTERNAL,m);return json(m);}
  }
  if(method==='GET'&&path.endsWith('/channels/'+PUBLIC+'/messages/'+NEXT))return json(stored.get(PUBLIC));
  if(method==='GET'&&path.endsWith('/channels/'+INTERNAL+'/messages/'+NEXT))return json(stored.get(INTERNAL));
  if(method==='PATCH'){updated.push({path,body:options.body});return json({id:NEXT});}
  throw Error('Unexpected test route: '+method+' '+path);
 };
 const s=sandbox('kings-convoy-announcements.js',{fetch:transport});
 return {s,sent,updated};
}

test('duplicate public owner-bot posts block all Event delivery',async()=>{
 const x=fixture({publicPages:()=>[
  message('900000000000000199'),
  message('900000000000000198')
 ]});
 await x.s.run('main()');
 assert.equal(x.s.process.exitCode,1);
 assert.deepEqual(x.sent,[]);
 assert.deepEqual(x.updated,[]);
});

test('duplicate internal owner-bot posts stop the PUBLIC write too',async()=>{
 const x=fixture({internalPages:()=>[
  message('900000000000000199',true),
  message('900000000000000198',true)
 ]});
 await x.s.run('main()');
 assert.equal(x.s.process.exitCode,1);
 assert.deepEqual(x.sent,[]);
 assert.deepEqual(x.updated,[]);
});

test('same TruckersMP Event in two source threads fails preflight before any message',async()=>{
 const x=fixture({sourceDuplicate:true});
 await x.s.run('main()');
 assert.equal(x.s.process.exitCode,1);
 assert.deepEqual(x.sent,[]);
 assert.deepEqual(x.updated,[]);
});

test('a duplicate on older Discord history page cannot be hidden by first match',async()=>{
 const first=Array.from({length:100},(_,i)=>
  message((900000000000010000n-BigInt(i)).toString(),false,i===0?'42':'420'));
 const older=[message('900000000000009899',false,'42')];
 const x=fixture({publicPages:cursor=>cursor?older:first});
 await x.s.run('main()');
 assert.equal(x.s.process.exitCode,1);
 assert.deepEqual(x.sent,[]);
 assert.deepEqual(x.updated,[]);
});

test('a full ten-page Discord history is inconclusive, never a green posting permission',async()=>{
 const all=Array.from({length:1000},(_,i)=>
  message((900000000000020000n-BigInt(i)).toString(),false,'420'));
 const x=fixture({publicPages:cursor=>{
  if(!cursor)return all.slice(0,100);
  const offset=Number(900000000000020000n-BigInt(cursor))+1;
  return all.slice(offset,offset+100);
 }});
 await x.s.run('main()');
 assert.equal(x.s.process.exitCode,1);
 assert.deepEqual(x.sent,[]);
});

test('overlapping Discord pages block publication without modifying the channel',async()=>{
 const first=Array.from({length:100},(_,i)=>
  message((900000000000030000n-BigInt(i)).toString(),false,'420'));
 const x=fixture({publicPages:cursor=>cursor?[message(cursor,false,'42')]:first});
 await x.s.run('main()');
 assert.equal(x.s.process.exitCode,1);
 assert.deepEqual(x.sent,[]);
});

test('a safe original source with no existing announcements still publishes once',async()=>{
 const x=fixture();
 await x.s.run('main()');
 assert.equal(x.s.process.exitCode,0);
 assert.deepEqual(x.sent.map(v=>v.channel),['public','internal']);
});

