'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {recordMembershipObservation:record,membershipChangeField:field,milestoneField}=require('../official-membership-statistics');
const {sandbox}=require('./sandbox.cjs');
const a='2026-12-01T10:00:00.000Z', b='2026-12-01T15:00:00.000Z', c='2026-12-03T02:00:00.000Z';
test('official member history starts at real first observation and never calculates a synthetic zero',()=>{
  const first=record(undefined,110,a);
  assert.match(field(first).value,/Today: \*Collecting data\*/);
  assert.doesNotMatch(field(first).value,/\*\*0\*\*/);
  const state=require('../discord-milestone-state').initialize({version:2,memberCountAtLastUpdate:110,reachedMilestones:[]},{at:a,registerAt:a,community:590,drivers:72,trials:0,bots:12});
  assert.match(milestoneField(110,a,state).value,/590\/600/);
  assert.match(milestoneField(110,a,state).value,/72\/100/);
  assert.doesNotMatch(milestoneField(110,a,state).value,/110 \/ 150/);
  assert.deepEqual(record(first,110,a),first);
  const second=record(first,111,b);
  assert.match(field(second).value,/Today: \*\*\+1\*\* since/);
  const third=record(second,109,c);
  assert.match(field(third).value,/Today: \*Collecting data\*/);
  assert.match(field(third).value,/This Month: \*\*-1\*\* since .*\(2\/3 UTC days observed\)/);
  assert.equal(third.days.length,2);
  assert.equal(first.days[0].lastCount,110,'no mutation');
});
test('conflicting, out of order and invalid member observations fail closed',()=>{
  const first=record(undefined,110,a);
  assert.throws(()=>record(first,109,a),/Conflicting/);
  assert.throws(()=>record(first,109,'2026-11-30T12:00:00.000Z'),/Out-of-order/);
  for(const count of [0,null,'110',-1,20001])assert.throws(()=>record(first,count,b));
  assert.throws(()=>record({...first,days:[first.days[0],first.days[0]]},111,b));
  assert.throws(()=>record({...first,source:'unverified'},111,b));
  assert.throws(()=>record(first,111,'2026-12-01T12:00:00Z'));
});
test('full-map statistics reuses membership observations but does not refresh stale official-only aggregate fields',()=>{
  const prior={version:1,source:'truckersmp-official-v2',sourceMode:'map-independent',updatedAt:a,vtcMemberCount:110,kingsOnline:null,allTruckersMpPlayers:700,membershipObservations:record(undefined,110,a)};
  const s=sandbox('statistics.js',{env:{STATS_DISCORD_WEBHOOK_URL:'https://example.invalid'},files:{'data/live-tracker-official.json':JSON.stringify(prior)}});
  s.run('var series=prepareMembershipObservation(111,'+JSON.stringify(b)+');saveMembershipObservation(series)');
  const saved=JSON.parse(s.files.get('data/live-tracker-official.json'));
  assert.equal(saved.updatedAt,a);
  assert.equal(saved.vtcMemberCount,110);
  assert.equal(saved.allTruckersMpPlayers,700);
  assert.equal(saved.membershipObservations.days[0].lastCount,111);
  assert.equal(saved.membershipObservations.days[0].lastAt,b);
  assert.equal(s.files.has('data/statistics.json'),false);
});
test('corrupt persisted membership history is not overwritten or silently reinitialized',()=>{
  const bad='{"version":1,"source":"truckersmp-official-v2","sourceMode":"map-independent","membershipObservations":null}';
  const s=sandbox('live-outage-notice.js',{files:{'data/live-tracker-official.json':bad}});
  assert.throws(()=>s.run('prepareMembershipObservation(110,'+JSON.stringify(b)+')'));
  assert.equal(s.files.get('data/live-tracker-official.json'),bad);
});

test('verified full-map run updates the same independent series and independently reads back the existing Discord display',async()=>{
  const now=new Date().toISOString(),before=new Date(Date.parse(now)-60000).toISOString();
  const id='123456789012345678';
  const original={version:1,source:'truckersmp-official-v2',sourceMode:'map-independent',updatedAt:before,vtcMemberCount:110,kingsOnline:null,allTruckersMpPlayers:700,membershipObservations:record(undefined,110,before)};
  let message=null;
  const s=sandbox('statistics.js',{
    env:{STATS_DISCORD_WEBHOOK_URL:'https://discord.com/api/webhooks/'+id+'/stats'},
    files:{
      'data/live-tracker-official.json':JSON.stringify(original),
      'data/live-tracker-snapshot.json':JSON.stringify({version:2,updatedAt:now,members:111,online:1,ets2Online:1,atsOnline:0,activeServers:[{game:'ETS2',name:'Simulation 1',online:1}]}),
      'data/statistics.json':JSON.stringify({messageId:id,history:[{date:'2026-12-01',startMembers:110,members:110,peakOnline:1,peakETS2:1,peakATS:0,activitySamples:1,ets2PlayerSamples:1,atsPlayerSamples:0,serverPlayerSamples:{'ETS2 — Simulation 1':1},sampledHours:['2026-12-01T10:00:00.000Z']}],allTime:{peakOnline:1,peakETS2:1,peakATS:0}})
    },
    fetch:async(url,init)=>{
      assert.ok(url.endsWith('/messages/'+id));
      if(init.method==='PATCH'){message=JSON.parse(init.body);return new Response(null,{status:204});}
      if(init.method==='GET')return new Response(JSON.stringify(message),{status:200});
      throw Error('Unexpected request');
    }
  });
  // The VM sandbox intercepts fs, while the independent provenance validator
  // uses node:fs and is tested separately against real fixture files.
  s.run("loadStatistics=()=>{const raw=readJson(STATE_FILE);return {...raw,history:raw.history.map(normalizeDay)};}");
  await s.run('main()');
  assert.deepEqual(s.calls.map(call=>call.options.method),['PATCH','GET']);
  assert.match(message.embeds[0].fields.find(f=>f.name==='Next Milestone').value,/verified observation pending/);
  const updated=JSON.parse(s.files.get('data/live-tracker-official.json'));
  assert.equal(updated.updatedAt,before);
  assert.equal(updated.membershipObservations.days.at(-1).lastCount,111);
  assert.equal(JSON.parse(s.files.get('data/statistics.json')).sourceSnapshotAt,now);
});
