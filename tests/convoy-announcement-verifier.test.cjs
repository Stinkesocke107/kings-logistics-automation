'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {sandbox} = require('./sandbox.cjs');

const GUILD='1114967437788577792';
const FORUM='1506133821693755502';
const TARGET='1351613882791366838';
const BOT='987654321098765432';
const THREAD='987654321098765433';
const msg = (id,event='42',author=BOT)=>({
  id:String(id),channel_id:TARGET,author:{id:author,bot:author===BOT},
  content:'📣 **Kings Convoy Announcement — 2 Hours**\\n🔗 **Event ID:** `'+event+'`'
});
const json = body=>new Response(JSON.stringify(body),{
  headers:{'content-type':'application/json'}
});
function fixture(pages) {
  return sandbox('kings-convoy-announcement-verifier.js',{
    fetch:async url=>{
      if(url.endsWith('/users/@me')) return json({id:BOT,bot:true});
      if(url.endsWith('/channels/'+FORUM)) return json({id:FORUM,guild_id:GUILD,type:15});
      if(url.endsWith('/channels/'+TARGET)) return json({id:TARGET,guild_id:GUILD,type:0});
      if(url.endsWith('/guilds/'+GUILD+'/threads/active')) return json({threads:[{
        id:THREAD,parent_id:FORUM,name:'Monthly Convoy',
        thread_metadata:{archived:false,locked:false}
      }]});
      if(url.includes('/channels/'+THREAD+'/messages?')) return json([{
        id:'987654321098765434',channel_id:THREAD,author:{id:'987654321098765435',bot:false},
        content:'Event ID: 42',timestamp:new Date().toISOString()
      }]);
      if(url.includes('/events/42')) return json({response:{
        id:42,meetup_at:new Date(Date.now()+30*60*1000).toISOString(),start_at:new Date(Date.now()+60*60*1000).toISOString()
      }});
      if(url.includes('/channels/'+TARGET+'/messages?')) {
        const cursor=new URL(url).searchParams.get('before');
        return json(pages(cursor));
      }
      throw Error('Unexpected test GET route');
    }
  });
}

test('announcement scan counts duplicate bot posts, not the first match only',async()=>{
  const s=fixture(()=>[msg('900000000000000030'),msg('900000000000000029')]);
  const matches=await s.run("findAnnouncements('42', '"+BOT+"')");
  assert.equal(matches.length,2);
  assert.equal(s.calls.some(c=>c.options.method==='POST'),false);
});

test('announcement scan ignores other authors and exact different Event IDs',async()=>{
  const s=fixture(()=>[
    msg('900000000000000030','420'),
    msg('900000000000000029','42','987654321098765436'),
    msg('900000000000000028','42')
  ]);
  const found=await s.run("findAnnouncements('42', '"+BOT+"')");
  assert.equal(found.length,1);
});

test('duplicate announcements fail full in-window production verification',async()=>{
  const s=fixture(()=>[msg('900000000000000030'),msg('900000000000000029')]);
  await s.run('main()');
  const report=JSON.parse(s.files.get('output/kings-convoy-announcement-verification.json'));
  assert.equal(report.summary.duplicates,1);
  assert.equal(report.entries[0].state,'duplicate');
  assert.equal(report.entries[0].verified,false);
  assert.equal(report.entries[0].announcementMessageId,null);
  assert.equal(s.process.exitCode,1);
  assert.ok(s.calls.every(c=>(c.options.method||'GET')==='GET'));
});

test('announcement duplicate on a later history page cannot be skipped',async()=>{
  const first=Array.from({length:100},(_,i)=>
    msg((900000000000010000n-BigInt(i)).toString(),'420'));
  first[0]=msg('900000000000010000','42');
  const older=[msg('900000000000009899','42')];
  const s=fixture(cursor=>cursor?older:first);
  const matches=await s.run("findAnnouncements('42', '"+BOT+"')");
  assert.equal(matches.length,2);
});

test('a full ten-page history refuses exactly-once claims',async()=>{
  const pages=Array.from({length:1000},(_,i)=>
    msg((900000000000020000n-BigInt(i)).toString(),'420'));
  const s=fixture(cursor=>{
    if(!cursor)return pages.slice(0,100);
    const offset=Number(900000000000020000n-BigInt(cursor))+1;
    return pages.slice(offset,offset+100);
  });
  await assert.rejects(s.run("findAnnouncements('42', '"+BOT+"')"),/bound reached/);
});

test('overlapping Discord history pages fail closed',async()=>{
  const first=Array.from({length:100},(_,i)=>
    msg((900000000000030000n-BigInt(i)).toString(),'420'));
  const s=fixture(cursor=>cursor?[msg(cursor,'42')]:first);
  await assert.rejects(s.run("findAnnouncements('42', '"+BOT+"')"),/overlapping/);
});

