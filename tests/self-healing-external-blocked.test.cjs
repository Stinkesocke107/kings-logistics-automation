'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');
const repairs=['live-tracker','driver-updates','core-backup'];
function report(workflow='live-tracker.yml'){
 return {
   version:1,point:21,mode:'technical-safe-self-healing',
   safety:{
    allowlistedWorkflows:repairs.map(x=>x+'.yml'),
    convoyLiveDispatchAllowed:false,personnelWorkflowDispatchAllowed:false,
    discordMutationAllowed:false,roleOrMemberMutationAllowed:false,
    automaticRestoreAllowed:false,forcePushAllowed:false
   },
   planning:{planned:[{workflow}]},
   results:[{workflow,status:'failed',action:'dispatched',runId:123}]
 };
}
function state(){
 return {
   version:1,mode:'technical-safe-self-healing',
   repairs:Object.fromEntries(repairs.map(x=>[x,{attempts:[]}]))
 };
}
function health(extra=[]){
 const issues=[
   {id:'api-health:ETS2Map area',severity:'critical',system:'API Resilience'},
   {id:'api-health:truckersmp-map-live',severity:'critical',system:'API Resilience'},
   {id:'workflow-failed:live-tracker.yml',severity:'critical',system:'Live Tracker'},
   {id:'workflow-overdue:live-tracker.yml',severity:'critical',system:'Live Tracker'},
   {id:'stale-data:data/live-tracker-snapshot.json',severity:'critical',system:'Live Tracker'},
   {id:'stale-data:data/statistics.json',severity:'critical',system:'Statistics'},
   ...extra
 ];
 return {
   status:'UNHEALTHY',issues,
   summary:{
     criticalIssues:issues.filter(x=>x.severity==='critical').length,
     warnings:issues.filter(x=>x.severity==='warning').length
   }
 };
}
function verify(healing=report(),production=health()){
 const s=sandbox('self-healing-verifier.js',{files:{
  'output/self-healing.json':JSON.stringify(healing),
  'data/self-healing-state.json':JSON.stringify(state()),
  'data/system-health.json':JSON.stringify(production)
 }});
 s.run('main()');
 return {exitCode:s.process.exitCode,evidence:JSON.parse(s.files.get('output/self-healing-verification.json'))};
}
test('Self-Healing reports external outage as blocked, not repaired or engine malfunction',()=>{
 const {exitCode,evidence}=verify();
 assert.equal(exitCode,0);
 assert.equal(evidence.status,'EXTERNAL-LIVE-DATA-BLOCKED');
 assert.equal(evidence.healthy,false);
 assert.equal(evidence.technicalVerifierPassed,true);
 assert.equal(evidence.externalProviderBlocked,true);
 assert.equal(evidence.summary.criticalIssues,6);
 assert.ok(evidence.summary.failed>=1,'Unrecovered source remains visible in verifier evidence');
});
test('Self-Healing never disguises unrelated production critical faults as external map provider',()=>{
 const result=verify(report(),health([{id:'workflow-failed:convoy-checker.yml',severity:'critical',system:'Convoy'}]));
 assert.equal(result.exitCode,1);
 assert.equal(result.evidence.status,'SELF-HEALING-VERIFICATION-FAILED');
 assert.equal(result.evidence.externalProviderBlocked,false);
});
test('Self-Healing still fails when another allowlisted producer actually fails',()=>{
 const result=verify(report('driver-updates.yml'),health());
 assert.equal(result.exitCode,1);
 assert.equal(result.evidence.status,'SELF-HEALING-VERIFICATION-FAILED');
});
test('No provider outage means an unrelated failure cannot use external-blocked verdict',()=>{
 const production=health();
 production.issues=production.issues.filter(x=>!x.id.startsWith('api-health:'));
 production.summary.criticalIssues=production.issues.length;
 const result=verify(report(),production);
 assert.equal(result.exitCode,1);
 assert.equal(result.evidence.externalProviderBlocked,false);
});

test('repair evidence must match one-to-one for both ordinary and external-provider verdicts',()=>{
 const healthy={status:'HEALTHY',healthy:true,issues:[],summary:{criticalIssues:0,warnings:0}};
 const recovered=()=>{const r=report();r.results[0].status='recovered';return r;};
 assert.equal(verify(recovered(),healthy).evidence.status,'VERIFIED-SELF-HEALING');
 assert.equal(verify(suppressedReport(),healthy).evidence.status,'VERIFIED-SELF-HEALING');
 const cases=[
  r=>{r.results=[];},
  r=>{r.planning.planned=[];},
  r=>{r.results.push({...r.results[0]});},
  r=>{r.planning.planned.push({...r.planning.planned[0]});r.results.push({...r.results[0]});},
  r=>{r.results[0].workflow='core-backup.yml';},
  r=>{delete r.results;},
  r=>{delete r.planning.planned;},
  r=>{r.planning.planned=null;r.results=null;},
  r=>{r.results=[null];},
  r=>{r.planning.planned=[null];}
 ];
 for(const change of cases){
  for(const [make,production] of [[recovered,healthy],[report,health()],[recovered,coverageHealth()]]){
   const r=make();change(r);
   const outcome=verify(r,production);
   assert.equal(outcome.exitCode,1,change.toString());
   assert.equal(outcome.evidence.technicalVerifierPassed,false);
   assert.equal(outcome.evidence.externalProviderBlocked,false);
   const evidence=outcome.evidence.checks.find(c=>c.name==='Planned and executed repair evidence matches one-to-one');
   assert.equal(evidence?.ok,false,change.toString());
  }
 }
});

function coverageHealth(now=Date.now()){
 const deliveryAt=new Date(now-60000).toISOString();
 const sourceAt=new Date(now-65000).toISOString();
 const completedAt=new Date(now-30000).toISOString();
 const incidents=[
  {id:'live-map-coverage-unverified',severity:'critical'},
  {id:'stale-data:data/live-tracker-snapshot.json',severity:'critical'},
  {id:'stale-data:data/statistics.json',severity:'critical'},
  {id:'workflow-failed:monthly-report-verification.yml',severity:'warning'}
 ];
 return {
  status:'UNHEALTHY',healthy:false,checkedAt:new Date(now).toISOString(),
  issues:incidents,summary:{criticalIssues:3,warnings:1},
  workflows:[{file:'live-tracker.yml',ok:true,latestCompleted:{id:123,conclusion:'success',updatedAt:completedAt}}],
  data:{
   officialTracker:{mode:'map-independent',status:'verified',source:'official-vtc-and-servers',updatedAt:sourceAt,kingsOnline:null},
   liveDelivery:{version:1,mode:'fallback-delivered',source:'official-vtc-and-servers',checkedAt:deliveryAt,currentSourceAt:sourceAt,allDisplaysVerified:true,
    displaysVerified:['Live Tracker','Advanced Statistics','Central Overview'],livePlayerCountsAvailable:false,
    mapCoverage:{version:1,reason:'population-mismatch',checkedAt:sourceAt,serversChecked:8,serversExpected:11,
     population:{officialBefore:374,mapCount:371,officialAfter:374}}}
  }
 };
}
function suppressedReport(){
 const r=report();
 r.planning={planned:[],suppressed:[{workflow:'live-tracker.yml',suppressionReason:'map-coverage-unverified-scheduled-retry'}]};
 r.results=[];
 return r;
}
test('incomplete map with verified official fallback and no futile repair is an external coverage blocker, not full acceptance',()=>{
 const result=verify(suppressedReport(),coverageHealth());
 assert.equal(result.exitCode,0);
 assert.equal(result.evidence.status,'EXTERNAL-LIVE-DATA-BLOCKED');
 assert.equal(result.evidence.blockerKind,'incomplete-map-coverage');
 assert.equal(result.evidence.healthy,false);
 assert.equal(result.evidence.technicalVerifierPassed,true);
 assert.equal(result.evidence.summary.criticalIssues,3);
 assert.equal(result.evidence.summary.warnings,1);
});
test('successful exact live repair with stale original map and independently verified fallback can remain externally blocked',()=>{
 const h=coverageHealth();
 const r=report();
 r.results[0]={workflow:'live-tracker.yml',status:'verification-failed',verification:'tracker-snapshot-freshness',action:'dispatched',runId:123,conclusion:'success',completedAt:h.workflows[0].latestCompleted.updatedAt};
 const outcome=verify(r,h);
 assert.equal(outcome.exitCode,0);
 assert.equal(outcome.evidence.healthy,false);
 assert.equal(outcome.evidence.blockerKind,'incomplete-map-coverage');
 for(const patch of [{runId:124},{status:'failed'},{status:'pending-timeout'},{conclusion:'failure'},{verification:'other'},{completedAt:new Date(Date.now()-120000).toISOString()}]){
  const different={...r,results:[{...r.results[0],...patch}]};
  assert.equal(verify(different,h).exitCode,1,JSON.stringify(patch));
 }
});
test('coverage blocker never hides missing, old, partial, unrelated or failed delivery evidence',()=>{
 const cases=[
  h=>{h.data.liveDelivery.allDisplaysVerified=false;},
  h=>{h.data.liveDelivery.displaysVerified.pop();},
  h=>{h.data.liveDelivery.checkedAt=new Date(Date.now()-26*60000).toISOString();},
  h=>{h.data.liveDelivery.mapCoverage.population=null;},
  h=>{h.data.liveDelivery.mapCoverage.reason='provider-timeout';},
  h=>{h.data.officialTracker.status='not-verified';},
  h=>{h.data.officialTracker.updatedAt=new Date(Date.now()-600000).toISOString();},
  h=>{h.workflows[0].ok=false;},
  h=>{h.workflows[0].latestCompleted.conclusion='failure';},
  h=>{h.issues.push({id:'workflow-overdue:live-tracker.yml',severity:'critical'});h.summary.criticalIssues++;},
  h=>{h.issues.push({id:'workflow-failed:driver-updates.yml',severity:'critical'});h.summary.criticalIssues++;},
  h=>{h.summary.criticalIssues=4;},
  h=>{h.healthy=true;},
  h=>{h.data.liveDelivery.source='status-only';}
 ];
 for(const change of cases){
  const h=coverageHealth();change(h);
  const result=verify(suppressedReport(),h);
  assert.equal(result.exitCode,1,change.toString());
  assert.equal(result.evidence.externalProviderBlocked,false);
 }
});
test('coverage blocker cannot bypass non-map safety, missing repair result, or another failed repair',()=>{
 const h=coverageHealth();
 const r=suppressedReport();
 r.safety.automaticRestoreAllowed=true;
 assert.equal(verify(r,h).exitCode,1);
 const missing=report();missing.results=[];
 assert.equal(verify(missing,h).exitCode,1);
 assert.equal(verify(report('driver-updates.yml'),h).exitCode,1);
});
test('fresh identity mismatch is also a coverage blocker, not verified full source',()=>{
 const h=coverageHealth();
 h.data.liveDelivery.mapCoverage.reason='identity-unverified';
 delete h.data.liveDelivery.mapCoverage.population;
 const result=verify(suppressedReport(),h);
 assert.equal(result.exitCode,0);
 assert.equal(result.evidence.healthy,false);
 assert.equal(result.evidence.blockerKind,'incomplete-map-coverage');
});

test('delegated recovery is an external blocker only with the same exact successful run and verified fallback',()=>{
 const h=coverageHealth();
 const r=report();
 r.results[0]={workflow:'live-tracker.yml',status:'verification-failed',verification:'tracker-snapshot-freshness',action:'wait-scheduler',runId:123,conclusion:'success',completedAt:h.workflows[0].latestCompleted.updatedAt};
 const exact=verify(r,h);
 assert.equal(exact.exitCode,0);assert.equal(exact.evidence.healthy,false);
 r.results[0].runId=124;
 assert.equal(verify(r,h).exitCode,1);
});
