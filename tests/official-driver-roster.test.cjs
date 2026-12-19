'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');
const {validateOfficialRoster}=require('../official-driver-roster');
const a={user_id:101,id:1,username:'A'};
const b={user_id:'102',id:2,username:'B'};
const payload=members=>({error:false,response:{members}});
test('official roster validator rejects rather than drops malformed or duplicated identities',()=>{
  assert.equal(validateOfficialRoster(payload([a,b]),{details:true}).length,2);
  for(const rows of [[],[a,null],[a,{...b,user_id:true}],[a,{...b,user_id:0}],
      [a,{...b,user_id:'101'}],[a,{...b,user_id:102.5}]])
    assert.throws(()=>validateOfficialRoster(payload(rows)));
  for(const rows of [[a,{...b,id:1}],[a,{...b,id:null}],[a,{...b,username:' '}],[a,{...b,username:123}]])
    assert.throws(()=>validateOfficialRoster(payload(rows),{details:true}));
  assert.throws(()=>validateOfficialRoster({...payload([a]),error:true}));
});
test('all official roster consumers block ambiguous identities instead of losing Drivers',async()=>{
  for(const [script,entry] of [['driver-management.js','getCurrentMembers()'],['driver-updates.js','getCurrentMembers()'],['tracker.js','getOfficialMemberIds()']]){
    const s=sandbox(script,{fetch:async()=>new Response(JSON.stringify(payload([a,{...b,user_id:101}])),{status:200})});
    await assert.rejects(s.run(entry),/invalid or duplicate identities/);
  }
});
