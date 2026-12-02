'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {sandbox}=require('./sandbox.cjs');
const guild='1114967437788577792',id='999000000000000001';
const channel={id,guild_id:guild,type:0,name:'hr-leadership'};
const json=x=>new Response(JSON.stringify(x),{status:200});
test('probation refuses wrong guild, DM, wrong ID or missing guild for fixed channel',async()=>{
  for(const bad of [{...channel,guild_id:'999000000000000002'},{...channel,type:1},{...channel,id:'999000000000000003'},{...channel,guild_id:undefined}]){
    const s=sandbox('probation.js',{env:{HR_LEADERSHIP_CHANNEL_ID:id},fetch:async()=>json(bad)});
    await assert.rejects(s.run('resolveHrChannel()'),/channel identity is invalid/);
    assert.equal(s.calls.length,1);
  }
});
test('probation refuses ambiguous exact match or fuzzy near match',async()=>{
  for(const list of [[channel,{...channel,id:'999000000000000003'}],[{...channel,name:'hr-leadership-public'}]]){
    const s=sandbox('probation.js',{fetch:async()=>json(list)});
    await assert.rejects(s.run('resolveHrChannel()'),/missing or ambiguous/);
    assert.equal(s.calls.length,1);
  }
});
test('probation information is ticket-only, no mentions and stable bounded retry nonce',async()=>{
  const bodies=[];
  const s=sandbox('probation.js',{fetch:async(url,options)=>{
    if(options.method==='POST'){bodies.push(JSON.parse(options.body));return json({id:'999000000000000004'});}
    return json([channel]);
  }});
  const cmd='sendProbationReminder({tmpId:42,username:"SYNTHETIC",joinedAt:"2026-11-01T00:00:00.000Z"})';
  await s.run(cmd);await s.run(cmd);
  assert.equal(bodies.length,2);
  assert.equal(bodies[0].nonce,bodies[1].nonce);
  assert.equal(bodies[0].nonce.length,25);
  assert.equal(bodies[0].enforce_nonce,true);
  assert.deepEqual(bodies[0].allowed_mentions,{parse:[]});
  assert.match(bodies[0].content,/Information only.*No reply, reaction or command/s);
  assert.match(bodies[0].content,/decisions take place in the relevant HR ticket/);
});
test('probation API error does not expose private payload or channel ID',async()=>{
  const s=sandbox('probation.js',{fetch:async()=>new Response('PRIVATE_DRIVER_NAME',{status:403})});
  await assert.rejects(s.run('discord("/channels/'+id+'")'),e=>e.message.includes('HTTP 403')&&!e.message.includes('PRIVATE_DRIVER_NAME')&&!e.message.includes(id));
});
test('awards CLI selects last closed UTC month by default; explicit month still supported',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../kings-monthly-awards-review.js'),'utf8');
  assert.match(source,/process\.argv\[2\]\|\|previousClosedUtcMonth\(\)/);
});
