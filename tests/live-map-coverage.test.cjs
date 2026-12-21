'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');
const {safeCoverage,fallbackCoverage}=require('../live-map-coverage');
const {planRepairs,emptyState,runHealingCycle}=require('../self-healing');
const now=Date.now();
const at=offset=>new Date(now+offset*60000).toISOString();
const evidence=(patch={})=>({version:1,reason:'population-mismatch',checkedAt:at(-1),
  serversChecked:1,serversExpected:10,...patch});
const delivery=(patch={})=>({version:1,mode:'fallback-delivered',source:'official-vtc-and-servers',
  checkedAt:at(0),allDisplaysVerified:true,livePlayerCountsAvailable:false,
  displaysVerified:['Live Tracker','Advanced Statistics','Central Overview'],mapCoverage:evidence(),...patch});
const read=s=>JSON.parse(s.files.get('output/live-map-coverage.json'));
test('an immediate exact official recheck can verify the same map response without another full scan',async()=>{
  const s=sandbox('tracker.js');
  s.run(`
    var calls=0,queries=[];
    getServers=async()=>{calls++;return [{name:'A',game:'ATS',mapId:1,reportedPlayers:1},{name:'B',game:'ETS2',mapId:2,reportedPlayers:calls===1?2:1}];};
    getPlayers=async(server)=>{queries.push(server.mapId);return server.mapId===1?
     [{MpId:calls===1?1:3,VtcId:64284,Name:'PRIVATE_FIXTURE'}]:[{MpId:2,VtcId:0,Name:'Other'}];};
    getOptionalCities=async()=>[];
  `);
  const result=await s.run('getKingsOnline()');
  assert.equal(s.run('calls'),3); // initial, population recheck, final directory
  assert.equal(s.run('JSON.stringify(queries)'),'[1,2]');
  assert.equal(result.length,1);
  assert.equal(result[0].tmpId,1);
  assert.equal(read(s).reason,'all-servers-verified');
  assert.equal(read(s).serversChecked,2);
  assert.doesNotMatch(JSON.stringify(read(s)),/PRIVATE_FIXTURE/);
});
test('repeated population mismatch remains incomplete after one full retry and bounded server resample, no fabricated zero',async()=>{
  const s=sandbox('tracker.js');
  s.run(`var calls=0,mapReads=0;getServers=async()=>{calls++;return [{name:'A',game:'ATS',mapId:1,reportedPlayers:2}];};getPlayers=async()=>{mapReads++;return [];};waitForMapRefresh=async()=>{};`);
  await assert.rejects(s.run('getKingsOnline()'),/Only 0\/1/);
  assert.equal(s.run('calls'),5); // two initial/recheck pairs and one fresh directory after the resample
  assert.equal(s.run('mapReads'),3); // first complete attempt, retry, and one bounded resample
  assert.equal(read(s).reason,'population-mismatch');
  assert.deepEqual(read(s).population,{officialBefore:2,mapCount:0,officialAfter:2});
  assert.equal(read(s).serversExpected,1);
});
test('identity ambiguity and provider failure are distinguished and are NOT retried as population mismatch',async()=>{
  for(const [fixture,reason] of [
    ["return [{MpId:1,VtcId:null,Name:'SECRET_NAME'}]",'identity-unverified'],
    ["throw Object.assign(Error('SECRET_RAW_PROVIDER_BODY'),{status:403})",'provider-http'],
    ["throw Object.assign(Error('SECRET_RAW_PROVIDER_BODY'),{code:'API_INVALID_RESPONSE'})",'provider-response-unverified']
  ]){
    const s=sandbox('tracker.js');
    s.run(`var calls=0;getServers=async()=>{calls++;return [{name:'A',game:'ATS',mapId:1,reportedPlayers:1}];};getPlayers=async()=>{${fixture}};`);
    await assert.rejects(s.run('getKingsOnline()'));
    assert.equal(s.run('calls'),1);
    assert.equal(read(s).reason,reason);
    assert.doesNotMatch(JSON.stringify(read(s)),/SECRET/);
  }
});
test('coverage proof rejects stale, future, incomplete, untrusted or nonmatching fallback evidence',()=>{
  assert.equal(fallbackCoverage(delivery(),now).reason,'population-mismatch');
  for(const bad of [
    delivery({checkedAt:at(-2)}),delivery({checkedAt:at(-30)}),
    delivery({mapCoverage:evidence({checkedAt:at(10)})}),
    delivery({mapCoverage:evidence({serversChecked:10})}),
    delivery({mapCoverage:evidence({reason:'probe-passed',serversChecked:0,serversExpected:0})}),
    delivery({mapCoverage:evidence({reason:'all-servers-verified',serversChecked:10})}),
    delivery({allDisplaysVerified:false}),delivery({displaysVerified:['Live Tracker']}),
    delivery({mode:'verified-live'}),delivery({livePlayerCountsAvailable:true})
  ])assert.equal(fallbackCoverage(bad,now),null);
  const sanitized=safeCoverage(evidence({raw:'PRIVATE',player:{id:123},position:[1,2]}),now);
  assert.deepEqual(Object.keys(sanitized).sort(),['checkedAt','reason','serversChecked','serversExpected','version'].sort());
});
test('fallback persists only the sanitized run-local coverage evidence and never calls it full live',()=>{
  const s=sandbox('live-outage-notice.js',{files:{
    'output/live-map-coverage.json':JSON.stringify(evidence({player:'PRIVATE_NAME'}))
  }});
  const proof=s.run("require('./live-systems-delivery').recordFallbackDelivery({displayResults:[{label:'Live Tracker',ok:true},{label:'Advanced Statistics',ok:true},{label:'Central Overview',ok:true}]})");
  assert.equal(proof.mapCoverage.reason,'population-mismatch');
  assert.equal(proof.livePlayerCountsAvailable,false);
  assert.doesNotMatch(JSON.stringify(proof),/PRIVATE_NAME/);
});
test('monitor reports a critical full-map failure despite successful API calls or delivered fallback',()=>{
  const s=sandbox('system-monitoring.js');
  const result=s.run(`var findings=[];var coverage=checkMapCoverage(${JSON.stringify(delivery())},findings,${now});({findings,coverage})`);
  assert.equal(result.findings.length,1);
  assert.equal(result.findings[0].id,'live-map-coverage-unverified');
  assert.equal(result.findings[0].severity,'critical');
  assert.equal(result.coverage.reason,'population-mismatch');
});
function health(patch={}){
  return {status:'UNHEALTHY',issues:[
    {id:'live-map-coverage-unverified',severity:'critical'},
    {id:'stale-data:data/live-tracker-snapshot.json',severity:'critical'},
    {id:'stale-data:data/statistics.json',severity:'critical'}
  ],workflows:[{file:'live-tracker.yml',ok:true}],
  data:{liveDelivery:delivery(),officialTracker:{mode:'map-independent',status:'verified'}},...patch};
}
test('scheduled retries avoid redundant manual repair while proven incomplete coverage remains critical',async()=>{
  const h=health();
  const plan=planRepairs(h,emptyState(),now);
  assert.equal(plan.plans.length,0);
  assert.equal(plan.suppressed[0].suppressionReason,'map-coverage-unverified-scheduled-retry');
  assert.ok(plan.unresolvedUnsafe.some(x=>x.id==='live-map-coverage-unverified'));
  const cycle=await runHealingCycle({health:h,state:emptyState(),nowMs:now,execute:async()=>{throw Error('must not dispatch')}});
  assert.equal(cycle.status,'escalation-required');
  assert.equal(cycle.results.length,0);
});
test('failed producer, missing/stale proof or failed display do not suppress a genuine safe recovery',()=>{
  const base=health();
  for(const h of [
    health({workflows:[{file:'live-tracker.yml',ok:false}]}),
    health({issues:[...base.issues,{id:'workflow-failed:live-tracker.yml',severity:'critical'}]}),
    health({data:{...base.data,liveDelivery:delivery({mapCoverage:evidence({checkedAt:at(-30)})})}}),
    health({data:{...base.data,liveDelivery:delivery({allDisplaysVerified:false})}}),
    health({data:{...base.data,liveDelivery:delivery({mapCoverage:evidence({reason:'provider-http'})})}})
  ])assert.equal(planRepairs(h,emptyState(),now).plans.length,1);
});

test('if both directory observations disagree, retry from scratch and do not mix first partial scan identities',async()=>{
  const s=sandbox('tracker.js');
  s.run(`
    var calls=0,queries=[];
    getServers=async()=>{calls++;return [{name:'A',game:'ATS',mapId:1,reportedPlayers:1},{name:'B',game:'ETS2',mapId:2,reportedPlayers:calls<=2?2:1}];};
    getPlayers=async(server)=>{queries.push(server.mapId);return server.mapId===1?
      [{MpId:calls<=2?1:3,VtcId:64284,Name:'PRIVATE_FIXTURE'}]:[{MpId:2,VtcId:0,Name:'Other'}];};
    getOptionalCities=async()=>[];
  `);
  const result=await s.run('getKingsOnline()');
  assert.equal(s.run('calls'),4);
  assert.equal(s.run('JSON.stringify(queries)'),'[1,2,1,2]');
  assert.equal(result.length,1);
  assert.equal(result[0].tmpId,3);
  assert.equal(read(s).reason,'all-servers-verified');
});

test('same-sized but changed active-server directory cannot rescue a count mismatch',async()=>{
  const s=sandbox('tracker.js');
  s.run(`
    var calls=0;
    getServers=async()=>{calls++;return [{name:'A',game:'ATS',mapId:calls%2?1:2,reportedPlayers:calls%2?2:1}];};
    getPlayers=async()=>[{MpId:1,VtcId:64284,Name:'PRIVATE'}];
  `);
  await assert.rejects(s.run('getKingsOnline()'));
  assert.equal(s.run('calls'),4);
  assert.equal(read(s).reason,'directory-changed');
  assert.equal(read(s).serversChecked,0);
});

test('an initially empty server that becomes occupied is never silently counted as zero',async()=>{
  const s=sandbox('tracker.js');
  s.run(`
    var calls=0,queries=0;
    getServers=async()=>{calls++;return [{name:'A',game:'ETS2',mapId:1,reportedPlayers:calls%2?0:1}];};
    getPlayers=async()=>{queries++;return [];};
  `);
  await assert.rejects(s.run('getKingsOnline()'));
  assert.equal(s.run('calls'),4);
  assert.equal(s.run('queries'),0);
  assert.equal(read(s).reason,'directory-changed');
});

test('only bounded aggregate count discrepancy persists, not provider payloads or unverified matching data',()=>{
  const value=safeCoverage(evidence({population:{officialBefore:58,mapCount:0,officialAfter:59,private:'SECRET'}}),now);
  assert.deepEqual(value.population,{officialBefore:58,mapCount:0,officialAfter:59});
  assert.doesNotMatch(JSON.stringify(value),/SECRET/);
  for(const p of [
    {officialBefore:5,mapCount:6,officialAfter:6},
    {officialBefore:-1,mapCount:0,officialAfter:1},
    {officialBefore:1,mapCount:100001,officialAfter:2},
    {officialBefore:1,mapCount:'0',officialAfter:1}
  ])assert.equal(safeCoverage(evidence({population:p}),now).population,undefined);
});

test('directory change is a genuine critical fallback signal, even without map-population counts',()=>{
  const coverage=fallbackCoverage(delivery({mapCoverage:evidence({reason:'directory-changed',serversChecked:0,serversExpected:0})}),now);
  assert.equal(coverage.reason,'directory-changed');
});
