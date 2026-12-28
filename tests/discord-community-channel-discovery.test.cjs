'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DEFAULT_GUILD}=require('../kings-discord-channel-source');
const {discoverCommunityChannels,verifyChannels}=require('../discord-channel-inventory-audit');
const ch=(id,name,type=0,extra={})=>({id:String(100000000000000000n+BigInt(id)),name,type,...extra});
const audit=channels=>Object.fromEntries(discoverCommunityChannels(channels,DEFAULT_GUILD).map(x=>[x.key,x.status]));
test('existing exact-name metadata hints are candidates, not live verification',()=>{
  const c=[ch(1,'👋︱welcome-and-leave'),ch(2,'verification'),ch(3,'suggestions',15),
    ch(4,'mod-logs'),ch(5,'blacklist'),ch(6,'support-center')];
  assert.deepEqual(audit(c),{welcome:'CANDIDATE_ONLY',leave:'CANDIDATE_ONLY',verification:'CANDIDATE_ONLY',
    suggestions:'CANDIDATE_ONLY','moderation-logs':'CANDIDATE_ONLY',blacklist:'CANDIDATE_ONLY','ticket-entry':'CANDIDATE_ONLY'});
  const output=discoverCommunityChannels(c,DEFAULT_GUILD);
  assert.ok(output.every(x=>Object.keys(x).sort().join(',')==='key,status'));
  assert.ok(c.every(x=>!JSON.stringify(output).includes(x.id)));
});
test('duplicate candidate names stay ambiguous; fuzzy names and categories do not qualify',()=>{
  const result=audit([ch(1,'tickets'),ch(2,'support-center'),ch(3,'verification',4),ch(4,'private-suggestions-backup'),
    ch(5,'moderation-logs',15),ch(6,'welcome',11),ch(7,'goodbye')]);
  assert.equal(result['ticket-entry'],'AMBIGUOUS');
  for(const key of ['verification','suggestions','moderation-logs','welcome','blacklist'])assert.equal(result[key],'NOT_FOUND_BY_NAME');
  assert.equal(result.leave,'CANDIDATE_ONLY');
});
test('incomplete/invalid, duplicate-ID, mismatched-guild inventory cannot establish even a candidate',()=>{
  for(const c of [[],null,[ch(1,'welcome'),ch(1,'leave')],[ch(1,'welcome',0,{guild_id:'200000000000000000'})],
    [ch(1,'welcome'),{id:'bad',name:'other',type:0}],[ch(1,'welcome',null)]]){
    assert.ok(discoverCommunityChannels(c,DEFAULT_GUILD).every(x=>x.status==='INVENTORY_UNVERIFIED'));
  }
  assert.ok(discoverCommunityChannels([ch(1,'welcome')],'200000000000000000').every(x=>x.status==='INVENTORY_UNVERIFIED'));
});
test('advisory discovery does not modify confirmed mapping or candidate metadata',()=>{
  const c=[ch(1,'welcome'),ch(2,'moderation-logs',0,{permission_overwrites:[{id:'sensitive'}]})];
  const before=JSON.stringify(c);
  const targets=[{key:'confirmed',id:c[0].id,name:'welcome',types:[0],group:'public'}];
  const verified=verifyChannels(c,DEFAULT_GUILD,targets);
  discoverCommunityChannels(c,DEFAULT_GUILD);
  assert.deepEqual(verifyChannels(c,DEFAULT_GUILD,targets),verified);
  assert.equal(verified[0].status,'VERIFIED');
  assert.equal(JSON.stringify(c),before);
});
