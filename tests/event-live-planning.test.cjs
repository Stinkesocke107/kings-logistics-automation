'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {sandbox}=require('./sandbox.cjs');
const {evaluate}=require('../convoy-planning-limits');
const {inspectInline,STATUS}=require('../event-calendar-inline-checker');
const {publicReceipt}=require('../convoy-generation');
const {planningGeneration,pending}=require('../convoy-planning-alerts');
const {build,encode,decode,trusted,invitationProjection,captureLiveInvitation}=require('../event-live-planning');
const {buildEventEmbed}=require('../event-leadership-dashboard-embed');
const NOW=Date.parse('2027-03-20T12:00:00Z'),SECRET='x'.repeat(32),RUN='234567';
function fixture(){
  const G='1114967437788577792',F='1550619824005062697';
  const event={eventId:'synthetic-private-event',threadId:'777777777777777777',
    name:'Private fixture title',status:'Scheduled',ignored:false,testThread:false,
    validation:{parsed:{eventType:'Partner Convoy',departureAtUtc:'2027-03-24T18:00:00Z'}}};
  const threads=[event,{...event,eventId:'synthetic-private-second',threadId:'777777777777777778'}];
  const report={guildId:G,forumId:F,mode:'READ_ONLY',generatedAt:'2027-03-20T11:50:00Z',
    finalization:{finalizedAt:'2027-03-20T11:55:00Z'},sourceCompleteness:{status:'ok'},
    centerSynchronization:{complete:true},centerFinalization:{complete:true},
    summary:{totalThreads:threads.length,actualConvoys:threads.length},threads};
  const planning=evaluate(threads,{includeUnclassified:true});
  const overview={guildId:G,forumId:F,generatedAt:'2027-03-20T11:56:00Z',
    sourceVerification:{complete:true,generatedAt:report.generatedAt,finalizedAt:report.finalization.finalizedAt},
    planning,displayPlanning:planning,
    overall:{realConvoySubmissions:threads.length,convoyReadErrors:0,legacyImportedConvoys:0,legacyDuplicatesSuppressed:0},
    registeredConvoys:threads.map(t=>({source:'convoy-center',threadId:t.threadId,eventId:t.eventId,
      status:t.status,eventType:t.validation.parsed.eventType,departureAtUtc:t.validation.parsed.departureAtUtc}))};
  overview.managementParticipationPlan=require('../convoy-participation').managementParticipationPlan(report,overview);
  const data={report,overview};
  const calendar=inspectInline({nowMs:NOW,read:k=>data[k]});
  assert.equal(calendar.status,STATUS.READY);
  const receipt=publicReceipt(overview,calendar,NOW);
  const ledger={version:1,sent:pending(planningGeneration(planning,overview,calendar,NOW),{sent:[]}).map(n=>n.key)};
  return {...data,calendar,receipt,planning,ledger,runId:RUN,now:NOW};
}
test('live projection is the verified shared generation; ciphertext and plaintext allowlist omit original metadata',()=>{
  const d=fixture(),value=build(d);
  assert.equal(value.tracked,2);
  assert.equal(value.currentNotices,1);
  assert.equal(value.futureDaysWithShortDepartureGap,1);
  assert.equal(value.version,4);
  assert.deepEqual(value.participationPlan,{month:'2027-03',currentMonth:2,nextMonth:0,laterMonths:0,undated:0,pendingEventLink:0,total:2,currentYear:2,nextYear:0,laterYears:0});
  assert.equal(trusted({...value,participationPlan:{...value.participationPlan,total:99}},NOW),null);
  const {participationPlan,...v3}=value;v3.version=3;
  assert.deepEqual(decode(encode(v3,SECRET,NOW),SECRET,NOW),v3);
  assert.equal(value.invitation,null);
  assert.deepEqual(value.statistics,{month:'2027-03',total:2,kings:0,partner:2,external:0,
    unclassified:0,completed:0,cancelled:0,confirmedSlots:0,elapsed:0,undated:0});
  const {invitation,...v2}=v3;
  v2.version=2;
  assert.deepEqual(decode(encode(v2,SECRET,NOW),SECRET,NOW),v2);
  const {statistics,...old}=v2;
  old.version=1;
  assert.deepEqual(decode(encode(old,SECRET,NOW),SECRET,NOW),old);
  assert.equal(trusted({...value,statistics:{...statistics,total:3}},NOW),null);
  assert.equal(trusted({...value,statistics:{...statistics,month:'2027-04'}},NOW),null);
  assert.equal(trusted({...value,statistics:{...statistics,sourceId:'private'}},NOW),null);
  const sealed=encode(value,SECRET,NOW);
  assert.deepEqual(decode(sealed,SECRET,NOW),value);
  for(const marker of ['Private fixture title','synthetic-private','777777777777777777'])
    assert.ok(!JSON.stringify(value).includes(marker)&&!JSON.stringify(sealed).includes(marker));
  assert.equal(decode(sealed,'y'.repeat(32),NOW),null);
  assert.equal(decode(sealed,SECRET,NOW+16*60000),null);
  assert.equal(trusted({...value,reviewCode:'secret'},NOW),null);
});
function invitationFixture(){
  const {FORUM,GUILD,MODES,summarizeTracker}=require('../event-invitation-tracker-source');
  const tagIds=MODES.map((_,i)=>String(777777777777777760n+BigInt(i)));
  const forum={id:FORUM,guild_id:GUILD,type:15,available_tags:MODES.map((name,i)=>({id:tagIds[i],name}))};
  const threads=[],messagesByThread=new Map();
  let count=0;
  const add=(tag,labels,vtc,eventId)=>{
    const id=String(777777777777777800n+BigInt(count++*10));
    const thread={id,parent_id:FORUM,applied_tags:tag===null?[]:[tagIds[tag]],name:'synthetic private invitation'};
    const replies=labels.map((label,i)=>({id:String(BigInt(id)+BigInt(i+1)),channel_id:id,author:{id:'777777777777777999',bot:false},
      content:'Synthetic VTC — TMP VTC page: https://truckersmp.com/vtc/'+vtc+' — Invited by: @Tester — Response: '+label}));
    threads.push(thread);
    messagesByThread.set(id,[{id,channel_id:id,content:'https://truckersmp.com/events/'+eventId},...replies]);
  };
  add(0,['Pending'],101,201);
  add(1,['Accepted','Declined'],102,202);
  add(2,['Pending'],103,203);
  add(null,['Pending'],104,204);
  const centerReport={mode:'READ_ONLY',threads:[{eventId:'201'}]};
  let snapshot;
  const observation=summarizeTracker({forum,threads,messagesByThread,centerReport,nowMs:NOW,onPrivateInventory:v=>{snapshot=v;}});
  return {forum,threads,messagesByThread,centerReport,observation,snapshot};
}
test('live invitation projection reconciles original claims, distinguishes open tagged follow-up, and contains only aggregate data',()=>{
  const f=invitationFixture();
  const invitation=invitationProjection(f.observation,f.snapshot,NOW);
  assert.deepEqual(invitation.followUp,{pending:1,notRecorded:1});
  assert.equal(invitation.observation.recordedPending,3);
  assert.equal(invitation.observation.replyNotRecorded,1);
  assert.equal(invitation.observation.linkedToCenter,1);
  const v=build({...fixture(),invitation});
  assert.deepEqual(decode(encode(v,SECRET,NOW),SECRET,NOW),v);
  assert.doesNotMatch(JSON.stringify(v),/threadId|messageId|vtcId|Synthetic VTC|7777777777777778|https:/);
  assert.equal(trusted({...v,invitation:{...invitation,privateId:'secret'}},NOW),null);
  assert.equal(trusted({...v,invitation:{...invitation,observation:{...f.observation,observedAt:new Date(NOW-1000).toISOString()}}},NOW),null);
  assert.equal(trusted({...v,invitation:{...invitation,followUp:{pending:99,notRecorded:1}}},NOW),null);
  assert.throws(()=>invitationProjection({...f.observation,recordedPending:0},f.snapshot,NOW));
  assert.throws(()=>invitationProjection(f.observation,{...f.snapshot,rows:f.snapshot.rows.slice(1)},NOW));
  const e=buildEventEmbed({},SECRET,NOW,v);
  const field=e.fields.find(x=>x.name.includes('Invitation Tracker'));
  assert.match(field.value,/Shared-run Tracker scan/);
  assert.match(field.value,/Non-completed tagged threads: pending \*\*1\*\* · not recorded \/ conflicting \*\*1\*\*/);
  assert.match(field.value,/pending \*\*3\*\*/);
  assert.doesNotMatch(JSON.stringify(e),/Synthetic VTC|7777777777777778|!kings-review/);
  const work=e.fields.find(x=>x.name.includes('Next Staff Step'));
  assert.match(field.value,/Non-completed tagged threads: pending \*\*1\*\* · not recorded \/ conflicting \*\*1\*\*/);
  assert.ok(work.value.includes('further review categories')||work.value.includes('pending/undocumented replies')); 
});
test('failed fresh Invitation scan never relabels separate stored counts as current or blocks Convoy statistics',()=>{
  const f=invitationFixture();
  const live=build(fixture());
  assert.equal(live.invitation,null);
  const state={invitationSourceObservation:f.observation};
  const field=buildEventEmbed(state,SECRET,NOW,live).fields.find(x=>x.name.includes('Invitation Tracker'));
  assert.match(field.value,/Unavailable — current shared-run/);
  assert.doesNotMatch(field.value,/documented unique VTC/);
  const work=buildEventEmbed(state,SECRET,NOW,live).fields.find(x=>x.name.includes('Next Staff Step'));
  assert.match(work.value,/Invitation Tracker source access/);
  assert.equal(live.statistics.total,2);
});
test('actual Invitation source reader is used with GET only and rejects failed or partial scan without aborting core generation',async()=>{
  const f=invitationFixture();
  const calls=[];
  const request=async(url,opt)=>{
    calls.push(url);assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');assert.ok(opt.signal);
    const route=new URL(url).pathname.replace('/api/v10','');
    if(route==='/channels/'+f.forum.id)return new Response(JSON.stringify(f.forum));
    if(route.endsWith('/threads/active'))return new Response(JSON.stringify({threads:f.threads}));
    if(route.endsWith('/threads/archived/public'))return new Response(JSON.stringify({threads:[],has_more:false}));
    const m=route.match(/\/channels\/(\d+)\/messages$/);
    if(m&&f.messagesByThread.has(m[1]))return new Response(JSON.stringify(f.messagesByThread.get(m[1])));
    throw Error('unapproved route');
  };
  const args={report:f.centerReport,token:SECRET,transport:request,clock:()=>NOW};
  assert.deepEqual((await captureLiveInvitation(args)).followUp,{pending:1,notRecorded:1});
  assert.equal(calls.length,7);
  assert.equal(await captureLiveInvitation({...args,transport:async()=>new Response('',{status:429})}),null);
  assert.equal(await captureLiveInvitation({...args,report:{mode:'unverified'}}),null);
});
test('mixed, stale, incomplete, unpersisted warnings or a missing stored readback fail closed',()=>{
  for(const mutate of [
    d=>{d.overview.displayPlanning={...d.overview.displayPlanning,warnings:[]}},
    d=>{d.planning={...d.planning,warnings:[]}},
    d=>{d.ledger.sent=[]},
    d=>{d.receipt.overviewReadbackVerified=false},
    d=>{d.report.generatedAt='2027-03-20T11:49:00Z'},
    d=>{d.now+=16*60000}
  ]){const d=fixture();mutate(d);assert.throws(()=>build(d));}
});
test('live fields render the shared timestamp and reconciled warning count; no private review tokens',()=>{
  const value=build(fixture()),embed=buildEventEmbed({},SECRET,NOW,value);
  assert.match(embed.fields[0].value,/Shared Convoy\/Calendar source/);
  assert.match(embed.fields[0].value,/Tracked \*\*2\*\*/);
  assert.match(embed.fields.find(x=>x.name.includes('Event Capacity')).value,/warning ledger reconciled \*\*1\*\*/);
  assert.doesNotMatch(JSON.stringify(embed),/synthetic-private|777777777777777777|!kings-review/);
  assert.match(buildEventEmbed({},SECRET,NOW+16*60000,value).fields[0].value,/Unavailable/);
});
test('event-live scope requires exact generation and current access; only fixed operational publication',async()=>{
  const sb=sandbox('leadership-dashboard.js');
  const vm=sb.context;
  vm.live=build(fixture());vm.now=NOW;vm.runId=RUN;vm.sent=[];
  const expr="publishEventLive({state:{messageIds:{}},botId:'777777777777777777',live,runId,now,readReports:()=>({}),inspect:async()=>({department:'Events',status:'matches-observed-policy',everyoneDenied:true,botCanView:true,departmentRoleCount:6,explicitOtherGrants:0,unexpectedHumanViewers:0,unexpectedBotViewers:0,eligibleWithoutAccess:0,adminBypassHuman:0}),publish:async(s,b,e,k)=>sent.push(k)})";
  await sb.run(expr);
  assert.deepEqual(vm.sent,['event']);
  vm.runId='other';await assert.rejects(sb.run(expr),/generation/);
  vm.runId=RUN;await assert.rejects(sb.run(expr.replace("matches-observed-policy","review")),/access/);
  assert.equal(vm.sent.length,1);
});
test('existing workflows require Calendar before warning and only successful live Convoy completion enters Event scope',()=>{
  const wf=fs.readFileSync('.github/workflows/convoy-checker.yml','utf8');
  const warning=wf.slice(wf.indexOf('      - name: Notify Event Leadership'),wf.indexOf('      - name: Persist sent planning alert keys'));
  assert.match(warning,/steps.event_calendar_readonly.outcome == 'success'/);
  const store=wf.slice(wf.indexOf('      - name: Persist encrypted shared Event Leadership live projection'));
  assert.match(store,/cmp -s/);
  assert.match(store,/steps.mode.outputs.dry_run != 'true'/);
  const dash=fs.readFileSync('.github/workflows/leadership-dashboard.yml','utf8');
  const job=wf.slice(wf.indexOf('  event-leadership-live:'));
  assert.match(job,/needs.check-convoys.result == 'success'/);
  assert.match(job,/needs.check-convoys.outputs.dry_run == 'false'/);
  assert.match(job,/KINGS_CONVOY_LIVE_RUN_ID: .*github.run_id/);
  assert.match(job,/group: kings-consolidated-leadership-dashboard/);
  assert.match(dash,/group: kings-consolidated-leadership-dashboard/);
  assert.doesNotMatch(dash,/workflows: .*Kings Convoy Checker/);
});
test('live registration snapshot uses verified UTC departure over a divergent date claim; undated sources are not assigned a month',()=>{
 const d=fixture(),stats=require('../event-live-planning').currentStatistics;
 d.overview.registeredConvoys[0].eventDate='2027-02-28';
 d.overview.registeredConvoys[1].departureAtUtc=null;
 d.overview.registeredConvoys[1].eventDate=null;
 d.report.threads[1].validation={parsed:{eventType:'Partner Convoy'}};
 const result=stats(d.report,d.overview,NOW);
 assert.equal(result.month,'2027-03');
 assert.equal(result.total,1);
 assert.equal(result.partner,1);
 assert.equal(result.undated,1);
});

test('same management participation aggregate is bound to the verified overview and visible in Event Leadership',()=>{
 const d=fixture(),v=build(d);
 const text=require('../convoy-participation').participationPlanText(v.participationPlan);
 assert.ok(buildEventEmbed({},SECRET,NOW,v).fields.find(f=>f.name==='🔵 Live Overview').value.includes(text));
 assert.equal(trusted({...v,participationPlan:{...v.participationPlan,month:'2027-04'}},NOW),null);
 assert.equal(trusted({...v,participationPlan:{...v.participationPlan,privateThreadId:'synthetic'}},NOW),null);
 const corrupt=structuredClone(d);
 corrupt.overview.managementParticipationPlan.total++;
 corrupt.calendar=inspectInline({nowMs:NOW,read:k=>corrupt[k]});
 corrupt.receipt=publicReceipt(corrupt.overview,corrupt.calendar,NOW);
 assert.throws(()=>build(corrupt),/participation plan unverified/);
});
