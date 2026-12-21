'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');
test('statistics restart excludes earlier activity from period comparisons but retains all-time peak',()=>{
  const s=sandbox('statistics.js',{env:{STATS_DISCORD_WEBHOOK_URL:'https://example.invalid/test'}});
  const embed=s.run(`var state={history:[
    normalizeDay({date:'2026-12-18',startMembers:50,members:60,peakOnline:40,ets2PlayerSamples:100,sampledHours:['2026-12-18T00:00:00.000Z']}),
    normalizeDay({date:'2026-12-19',startMembers:60,members:62,peakOnline:3,atsPlayerSamples:3,sampledHours:['2026-12-19T00:00:00.000Z']})
  ],allTime:{peakOnline:40}};
  var observations=require('./official-membership-statistics').recordMembershipObservation(undefined,61,'2026-12-19T01:00:00.000Z');
  observations=require('./official-membership-statistics').recordMembershipObservation(observations,62,'2026-12-19T02:00:00.000Z');
  buildEmbed(state,{updatedAt:new Date('2026-12-19T02:00:00Z'),members:62,activity:{totalOnline:3,ets2Count:0,atsCount:3}},null,observations)`);
  const field=name=>embed.fields.find(f=>f.name===name).value;
  assert.match(field('Members'),/62 TruckersMP Members/);
  assert.match(field('Observed VTC membership change (UTC)'),/This Month: \*\*\+1\*\* since/);
  assert.match(field('Online Peaks'),/This Month: \*\*3\*\*/);
  assert.match(field('Online Peaks'),/All-Time Tracked: \*\*40\*\*/);
  assert.match(field('Activity This Month'),/ATS: \*\*100%\*\*/);
  assert.match(field('Activity Sample Coverage'),/Month: 1\/3 UTC hourly samples \(restart period\)/);
  assert.equal(s.run('state.history.length'),2);
});
