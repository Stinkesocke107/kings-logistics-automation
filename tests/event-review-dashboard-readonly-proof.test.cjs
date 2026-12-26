'use strict';
// Synthetic-only #18 Event Staff review -> fixed Discord dashboard read-back.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {encryptEventState}=require('../event-leadership-state');
const {COUNT_FIELDS}=require('../event-leadership-observation');
const {renderInvitationDashboardSource}=require('../event-invitation-tracker-source');
const {buildEventEmbed,buildEventPrivateReviewEmbed,renderOperationalReviewSummary}=require('../event-leadership-dashboard-embed');
const {seal}=require('../event-operations-dashboard-delivery');
const {GUILD}=require('../event-operations-discord-review-source');
const {run,FIELD,INVITATION_FIELD,TITLE,CHANNEL}=require('../event-review-dashboard-readonly-proof');
const NOW=Date.parse('2026-11-27T00:00:00.000Z');
const SECRET='SYNTHETIC_PRIVATE_EVENT_TEST_SECRET_MORE_THAN_32_BYTES';
const BOT='777777777777777771';
const MESSAGE='777777777777777772';
const PRIVATE_CHANNEL='777777777777777781',PRIVATE_MESSAGE='777777777777777782';
function state(){
 return {version:1,lastSnapshot:null,changeLog:[],
   publishedDailyKeys:[],publishedWeeklyKeys:[],publishedMonthlyKeys:[],
   weeklyReports:[],monthlyReports:[]};
}
function harness({
  rawState=state(),fieldValue=renderOperationalReviewSummary(rawState,NOW),
  invitationValue=renderInvitationDashboardSource(rawState.invitationSourceObservation,NOW),
  missingInvitation=false,duplicateInvitation=false,
  messageAuthor=BOT,channelId=CHANNEL,botId=BOT,
  plain=false,wrongMessage=false,mutateEmbed=embed=>embed,
  privateEnabled=false,privatePointer=true,privateOwner=BOT,mutatePrivate=embed=>embed,teamPointer=true
}={}){
 const calls=[];
 const enc=plain?rawState:encryptEventState(rawState,SECRET);
 const messageState={messageIds:teamPointer?{event:MESSAGE}:{}};
 if(privateEnabled&&privatePointer)messageState.eventOperationsPointer=seal(PRIVATE_CHANNEL,PRIVATE_MESSAGE,SECRET);
 const read=file=>{
   if(file.endsWith('event-leadership-report-state.json'))
     return JSON.stringify(enc);
   if(file.endsWith('leadership-dashboard-state.json'))
     return JSON.stringify(messageState);
   throw Error('Unexpected synthetic file read');
 };
 const reply=payload=>({ok:true,text:async()=>JSON.stringify(payload)});
 const transport=async(url,options)=>{
   calls.push({url,method:options.method,redirect:options.redirect});
   assert.equal(options.method,'GET');
   assert.equal(options.redirect,'error');
   assert.ok(options.signal);
   if(url.endsWith('/users/@me'))return reply({id:botId,bot:true});
   if(url.endsWith('/channels/'+CHANNEL+'/messages/'+MESSAGE))
     return reply({id:wrongMessage?BOT:MESSAGE,channel_id:channelId,
       author:{id:messageAuthor,bot:true},
       embeds:[mutateEmbed((()=>{
         const embed=buildEventEmbed(rawState,SECRET,NOW);
         embed.fields=embed.fields.filter(row=>!missingInvitation||row.name!==INVITATION_FIELD)
           .map(row=>row.name===FIELD?{...row,value:fieldValue}:
             row.name===INVITATION_FIELD?{...row,value:invitationValue}:row);
         if(duplicateInvitation)embed.fields.push({name:INVITATION_FIELD,value:invitationValue});
         return embed;
       })())]});
   if(privateEnabled&&url.endsWith('/channels/'+PRIVATE_CHANNEL+'/messages/'+PRIVATE_MESSAGE))
     return reply({id:PRIVATE_MESSAGE,channel_id:PRIVATE_CHANNEL,author:{id:privateOwner,bot:true},
       embeds:[mutatePrivate(buildEventPrivateReviewEmbed(rawState,SECRET,NOW))]});
   throw Error('Unexpected synthetic network request');
 };
 const env={DRIVER_STATE_KEY:SECRET,DISCORD_BOT_TOKEN:'SYNTHETIC_BOT_TOKEN'};
 return {calls,env,read,transport};
}
test('protected Event Staff review state equals stored owner-bot Discord progress after publication',async()=>{
 const h=harness();
 const r=await run({...h,nowMs:NOW});
 assert.equal(r.status,'VERIFIED');
 assert.equal(r.readOnlyDiscord,true);
 assert.equal(r.encryptedSource,true);
 assert.equal(r.fullDashboardVerified,true);
 assert.equal(r.staffCommandsExecuted,0);
 assert.equal(r.originalStaffApprovalsVerified,false);
 assert.equal(r.bookingsCreated,0);
 assert.equal(r.discordWrites,0);
 assert.equal(h.calls.length,2);
 assert.ok(h.calls.every(c=>c.method==='GET'&&c.redirect==='error'));
});
test('stale or incorrect live Staff progress is a hard failure, not a green delivery',async()=>{
 for(const h of [
   harness({fieldValue:'Old private review count'}),
   harness({messageAuthor:'777777777777777775'}),
   harness({channelId:'777777777777777775'}),
   harness({wrongMessage:true}),
   harness({plain:true})
 ])await assert.rejects(()=>run({...h,nowMs:NOW}),/unverified|invalid/i);
});
test('changed protected source without dashboard refresh fails closed',async()=>{
 const previous=state();
 const next={...previous,discordReviewCursor:'777777777777777775'};
 // The field value is intentionally different to represent a subsequent
 // real review publication mismatch. Never fake a real Staff command.
 const h=harness({rawState:next,fieldValue:'Older confirmed Staff progress'});
 await assert.rejects(()=>run({...h,nowMs:NOW}),/unverified/i);
});
test('missing token or protected key never reads private source nor contacts Discord',async()=>{
 const h=harness();
 let reads=0;
 await assert.rejects(()=>run({
   ...h,env:{DISCORD_BOT_TOKEN:'SYNTHETIC',DRIVER_STATE_KEY:'short'},
   read:()=>{reads++;throw Error('private state read occurred')},nowMs:NOW
 }),/unverified/i);
 assert.equal(reads,0);
 assert.equal(h.calls.length,0);
});
test('dashboard workflow checks private journal only after actual publication and uses no extra writes',()=>{
 const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/leadership-dashboard.yml'),'utf8');
 const publish=workflow.indexOf('run: node leadership-dashboard.js');
 const persist=workflow.indexOf('Persist dashboard message IDs');
 const verify=workflow.indexOf('run: node event-review-dashboard-readonly-proof.js');
 assert.ok(publish>=0&&persist>publish&&verify>persist);
 assert.match(workflow,/node --check event-review-dashboard-readonly-proof\.js/);
 assert.match(workflow,/DRIVER_STATE_KEY:/);
 assert.match(workflow,/DISCORD_BOT_TOKEN:/);
 const worker=fs.readFileSync(path.join(__dirname,'../event-review-dashboard-readonly-proof.js'),'utf8');
 assert.doesNotMatch(worker,/method:['"](?:POST|PATCH|DELETE)['"]/);
});

test('Invitation Tracker must match same encrypted source and exact stored Discord message',async()=>{
 const h=harness();
 assert.equal((await run({...h,nowMs:NOW})).status,'VERIFIED');
 for(const invalid of [
   harness({invitationValue:'Old invitation inventory'}),
   harness({missingInvitation:true}),
   harness({duplicateInvitation:true})
 ])await assert.rejects(()=>run({...invalid,nowMs:NOW}),/unverified/i);
});

test('fresh private Invitation Tracker source changes require the actual dashboard to refresh',async()=>{
 const make=(invitedVtcs,stamp=NOW)=>({
   version:1,readOnly:true,sourceForumVerified:true,
   tagSchemaVerified:true,invitationDecisionsVerified:false,
   staffApprovalsVerified:false,bookingsCreated:0,
   observedAt:new Date(stamp).toISOString(),
   convoyThreads:1,invitedVtcs,ongoingThreads:1,doneThreads:0,
   completedThreads:0,tagIssues:0,malformedReplies:0,
   duplicateVtcReplies:0,eventLinksRecorded:1,eventLinksMissing:0,
   duplicateConvoyEvents:0,linkedToCenter:1,recordedAccepted:0,
   recordedDeclined:0,recordedPending:0,replyNotRecorded:invitedVtcs
 });
 const previous=state();
 previous.invitationSourceObservation=make(1);
 const updated=state();
 updated.invitationSourceObservation=make(2);
 const previouslyPublished=renderInvitationDashboardSource(
   previous.invitationSourceObservation,NOW);
 assert.match(previouslyPublished,/unique VTC invites \*\*1\*\*/);
 const old=harness({rawState:updated,invitationValue:previouslyPublished});
 await assert.rejects(()=>run({...old,nowMs:NOW}),/unverified/i);
 const published=harness({rawState:updated});
 const result=await run({...published,nowMs:NOW});
 assert.equal(result.status,'VERIFIED');
 assert.equal(result.staffCommandsExecuted,0);
 assert.equal(result.discordWrites,0);
 assert.equal(result.originalStaffApprovalsVerified,false);
 assert.doesNotMatch(JSON.stringify(result),/777777777777|invitedVtcs/);
});

function fullyReconciledSource(nowMs=NOW){
 const at=new Date(nowMs).toISOString();
 const event={
   version:1,observedAt:at,sourceCompiledAt:new Date(nowMs-60_000).toISOString(),
   sourceReconciled:true,readOnly:true,historyVerified:false,
   staffApprovalsVerified:false,freeSlotsCertified:false,bookingsCreated:0,
   ...Object.fromEntries(COUNT_FIELDS.map(k=>[k,0])),
   historyMonthsWithClaims:0,historyMonthsWithoutClaims:24
 };
 const invites={
   version:1,readOnly:true,sourceForumVerified:true,tagSchemaVerified:true,
   invitationDecisionsVerified:false,staffApprovalsVerified:false,
   bookingsCreated:0,observedAt:at,
   convoyThreads:0,invitedVtcs:0,ongoingThreads:0,doneThreads:0,
   completedThreads:0,tagIssues:0,malformedReplies:0,
   duplicateVtcReplies:0,eventLinksRecorded:0,eventLinksMissing:0,
   duplicateConvoyEvents:0,linkedToCenter:0,recordedAccepted:0,
   recordedDeclined:0,recordedPending:0,replyNotRecorded:0
 };
 return {...state(),eventSourceObservation:event,invitationSourceObservation:invites};
}
test('manual strict source gate refuses matched but unverified dashboard and does not request Discord',async()=>{
 for(const raw of [
   state(),{...state(),eventSourceObservation:fullyReconciledSource().eventSourceObservation},
   {...fullyReconciledSource(),invitationSourceObservation:{
     ...fullyReconciledSource().invitationSourceObservation,
     tagSchemaVerified:false
   }},
   {...fullyReconciledSource(),eventSourceObservation:{
     ...fullyReconciledSource().eventSourceObservation,
     observedAt:new Date(NOW-37*3600000).toISOString(),
     sourceCompiledAt:new Date(NOW-37*3600000-60000).toISOString()
   }}
 ]){
   const h=harness({rawState:raw});
   await assert.rejects(()=>run({...h,nowMs:NOW,
     env:{...h.env,KINGS_EVENT_READBACK_REQUIRE_FRESH_SOURCE:'true'}}),
   /unverified/i);
   assert.equal(h.calls.length,0);
 }
});
test('strict live acceptance preflight only passes with fresh both-source state and stored bot fields',async()=>{
 const h=harness({rawState:fullyReconciledSource()});
 const result=await run({...h,nowMs:NOW,env:{
   ...h.env,KINGS_EVENT_READBACK_REQUIRE_FRESH_SOURCE:'true'
 }});
 assert.equal(result.status,'VERIFIED');
 assert.equal(result.staffCommandsExecuted,0);
 assert.equal(result.originalStaffApprovalsVerified,false);
 assert.equal(result.discordWrites,0);
 assert.equal(h.calls.length,2);
});


test('strict combined acceptance refuses a failed current invitation scan even when separate historic source is fresh',async()=>{
 const raw=fullyReconciledSource(),h=harness({rawState:raw});
 const at=n=>new Date(NOW-n*60000).toISOString();
 const live={version:3,runId:'1234',sourceAt:at(2),finalizedAt:at(1),overviewAt:at(.5),
   calendarVerifiedAt:at(.4),overviewReadbackAt:at(.3),tracked:0,scheduled:0,readyForApproval:0,
   needsInformation:0,completed:0,futureUnclassified:0,futureDaysRequiringReview:0,
   futureDaysOverDailyLimit:0,futureDaysWithShortDepartureGap:0,futurePartnerMonthsOver30:0,
   futureExternalMonthsOver30:0,currentNotices:0,
   statistics:{month:'2026-11',total:0,kings:0,partner:0,external:0,unclassified:0,
     completed:0,cancelled:0,confirmedSlots:0,elapsed:0,undated:0},invitation:null};
 const sealed=JSON.stringify(require('../event-live-planning').encode(live,SECRET,NOW));
 const read=(file,...args)=>file.endsWith('event-live-planning.json')?sealed:h.read(file,...args);
 await assert.rejects(()=>run({...h,read,nowMs:NOW,env:{...h.env,KINGS_EVENT_READBACK_REQUIRE_FRESH_SOURCE:'true'}}),
   err=>err.publicReason==='FRESH_INVITATION_SOURCE_UNVERIFIED');
 assert.equal(h.calls.length,0);
});
test('Event dashboard read-back identifies the safe failure class without private data',async()=>{
  for(const [caseName,h,reason] of [
    ['stale Staff field',harness({fieldValue:'SECRET_PRIVATE_EVENT_SOURCE'}),'STAFF_FIELD_MISMATCH'],
    ['stale Invitation field',harness({invitationValue:'SECRET_PRIVATE_INVITE_SOURCE'}),'INVITATION_FIELD_MISMATCH'],
    ['wrong owner bot',harness({messageAuthor:'777777777777777775'}),'BOT_OR_MESSAGE_UNVERIFIED'],
    ['invalid encrypted container',harness({plain:true}),'ENCRYPTED_SOURCE_UNVERIFIED']
  ]){
    await assert.rejects(()=>run({...h,nowMs:NOW}),err=>{
      assert.equal(err.publicReason,reason,caseName);
      assert.equal(err.message,'Kings private Event dashboard delivery unverified');
      assert.doesNotMatch(JSON.stringify(err),/SECRET_PRIVATE/);
      return true;
    });
  }
  const h=harness({rawState:state()});
  await assert.rejects(()=>run({...h,nowMs:NOW,
    env:{...h.env,KINGS_EVENT_READBACK_REQUIRE_FRESH_SOURCE:'true'}}),
    err=>err.publicReason==='FRESH_EVENT_SOURCE_UNVERIFIED');
  assert.equal(h.calls.length,0,'Unverified source must never contact Discord');
});


test('Event integration GET-only proof follows changes in the independent dashboard readback module',()=>{
  const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/event-leadership-reports.yml'),'utf8');
  const pushPaths=workflow.split('  push:')[1]?.split('  schedule:')[0]||'';
  assert.match(pushPaths,/event-review-dashboard-readonly-proof\.js/);
  assert.match(workflow,/event_integrated_source_verify:/);
  assert.match(workflow,/KINGS_EVENT_READBACK_REQUIRE_FRESH_SOURCE: 'true'/);
  assert.match(workflow,/continue-on-error: \$\{\{ github\.event_name == 'push' \}\}/);
});

test('entire protected dashboard rejects missing, stale or wrongly laid out overview fields',async()=>{
 const rawState=fullyReconciledSource();
 const source=buildEventEmbed(rawState,SECRET,NOW);
 for(const {name} of source.fields){
   for(const mutate of [
     fields=>fields.filter(row=>row.name!==name),
     fields=>fields.map(row=>row.name===name?{...row,value:'SECRET_PRIVATE_MISMATCH'}:row),
     fields=>fields.map(row=>row.name===name?{...row,inline:!row.inline}:row),
     fields=>[...fields,fields.find(row=>row.name===name)]
   ]){
     const h=harness({rawState,mutateEmbed:embed=>({...embed,fields:mutate(embed.fields)})});
     await assert.rejects(()=>run({...h,nowMs:NOW}),err=>{
       assert.match(err.publicReason,/FIELD_MISMATCH/);
       assert.doesNotMatch(JSON.stringify(err),/SECRET_PRIVATE/);
       return true;
     });
   }
 }
 for(const change of [
   embed=>({...embed,description:'Wrong caveats'}),
   embed=>({...embed,color:0}),
   embed=>({...embed,footer:{text:'Wrong footer'}}),
   embed=>({...embed,fields:[...embed.fields].reverse()}),
   embed=>({...embed,fields:[...embed.fields,{name:'Added field',value:'Unverified'}]})
 ]){
   const h=harness({rawState,mutateEmbed:change});
   await assert.rejects(()=>run({...h,nowMs:NOW}),err=>err.publicReason==='DASHBOARD_LAYOUT_MISMATCH');
 }
});

test('integrated GET-only acceptance verifies both exact owner-bot messages, not just team aggregates',async()=>{
 const rawState=fullyReconciledSource();
 const required={KINGS_EVENT_READBACK_REQUIRE_FRESH_SOURCE:'true',
   KINGS_EVENT_READBACK_REQUIRE_PRIVATE_REVIEW:'true',
   KINGS_EVENT_REVIEW_DISCORD_CHANNEL_ID:PRIVATE_CHANNEL};
 const good=harness({rawState,privateEnabled:true});
 const result=await run({...good,nowMs:NOW,env:{...good.env,...required}});
 assert.equal(result.status,'VERIFIED');
 assert.equal(result.fullDashboardVerified,true);
 assert.equal(result.privateReviewDashboardVerified,true);
 assert.equal(result.staffCommandsExecuted,0);
 assert.equal(result.discordWrites,0);
 assert.equal(good.calls.length,3);
 assert.ok(good.calls.every(c=>c.method==='GET'&&c.redirect==='error'));
 const bad=[
   harness({rawState,privateEnabled:true,privatePointer:false}),
   harness({rawState,privateEnabled:true,privateOwner:'777777777777777789'}),
   harness({rawState,privateEnabled:true,mutatePrivate:e=>({...e,description:'SECRET_WRONG_PRIVATE_REVIEW'})}),
   harness({rawState,privateEnabled:true,mutatePrivate:e=>({...e,fields:[]})}),
   harness({rawState,privateEnabled:false})
 ];
 for(const h of bad)await assert.rejects(()=>run({...h,nowMs:NOW,env:{...h.env,...required}}),err=>{
   assert.equal(err.publicReason,'PRIVATE_REVIEW_READBACK_UNVERIFIED');
   assert.doesNotMatch(JSON.stringify(err),/SECRET_WRONG_PRIVATE_REVIEW|777777777777/);
   return true;
 });
 // An absent/misconfigured secret cannot silently downgrade the required check.
 await assert.rejects(()=>run({...good,nowMs:NOW,env:{...good.env,...required,
   KINGS_EVENT_REVIEW_DISCORD_CHANNEL_ID:''}}),err=>err.publicReason==='PRIVATE_REVIEW_READBACK_UNVERIFIED');
});

function privateOnlyHarness({extraGrant=false,extraViewer=false,missingOwner=false,wrongRoleSecret=false,...overrides}={}){
 const ADMIN='777777777777777784',HEAD='777777777777777785',BOTROLE='777777777777777786';
 const OWNER='777777777777777787',MEMBER='777777777777777788',DRIVER='777777777777777789',OTHER='777777777777777790';
 const h=harness({rawState:fullyReconciledSource(),privateEnabled:true,teamPointer:false,...overrides});
 const roles=[{id:GUILD,name:'@everyone',permissions:'0'},
   {id:ADMIN,name:'Founder & CEO',permissions:'8'},{id:HEAD,name:'Head of Events',permissions:'0'},
   {id:BOTROLE,name:'Kings Systems',permissions:'0',managed:true,tags:{bot_id:BOT}},
   {id:DRIVER,name:'Kings Driver',permissions:'0'}];
 const members=[{user:{id:OWNER},roles:[ADMIN]},{user:{id:BOT,bot:true},roles:[BOTROLE]},
   {user:{id:MEMBER},roles:[HEAD]},{user:{id:OTHER},roles:[DRIVER]}];
 const ov=(id,allow,deny=0)=>({id,type:0,allow:String(allow),deny:String(deny)});
 const channel={id:PRIVATE_CHANNEL,guild_id:GUILD,type:0,name:'event-operations',
   permission_overwrites:[ov(GUILD,0,1024),ov(HEAD,3072),ov(BOTROLE,68608)]};
 if(extraGrant)channel.permission_overwrites.push(ov(DRIVER,1024));
 if(extraViewer)roles.find(r=>r.id===DRIVER).permissions='8';
 const data=new Map([
   ['/guilds/'+GUILD,{id:GUILD,owner_id:missingOwner?OTHER:OWNER}],
   ['/guilds/'+GUILD+'/roles',roles],
   ['/guilds/'+GUILD+'/members?limit=1000',missingOwner?members.filter(m=>m.user.id!==OTHER):members],
   ['/channels/'+PRIVATE_CHANNEL,channel]
 ]);
 const base=h.transport;
 h.transport=async(url,opt)=>{
   const route=url.replace('https://discord.com/api/v10','');
   if(!data.has(route))return base(url,opt);
   h.calls.push({url,method:opt.method,redirect:opt.redirect});
   assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');
   return {ok:true,text:async()=>JSON.stringify(data.get(route))};
 };
 h.env={...h.env,KINGS_EVENT_REVIEW_DISCORD_CHANNEL_ID:PRIVATE_CHANNEL,
   KINGS_EVENT_REVIEW_DISCORD_ROLE_IDS:wrongRoleSecret?'':ADMIN+','+HEAD};
 return h;
}

test('private-only post-persistence proof succeeds without an operative pointer, but cannot satisfy full acceptance',async()=>{
 const h=privateOnlyHarness();
 const result=await run({...h,nowMs:NOW,scope:'private-only'});
 assert.equal(result.status,'PRIVATE_REVIEW_ONLY_VERIFIED');
 assert.equal(result.fullDashboardVerified,false);
 assert.equal(result.privateReviewDashboardVerified,true);
 assert.equal(result.privateReviewAccessVerified,true);
 assert.equal(result.staffCommandsExecuted,0);assert.equal(result.discordWrites,0);
 assert.equal(result.bookingsCreated,0);assert.equal(result.originalStaffApprovalsVerified,false);
 assert.ok(h.calls.every(c=>c.method==='GET'&&c.redirect==='error'));
 assert.ok(h.calls.some(c=>c.url.includes('/members?limit=1000')));
 assert.ok(h.calls.some(c=>c.url.endsWith('/channels/'+PRIVATE_CHANNEL+'/messages/'+PRIVATE_MESSAGE)));
 assert.ok(!h.calls.some(c=>c.url.includes('/channels/'+CHANNEL)));
 await assert.rejects(()=>run({...h,nowMs:NOW}),err=>err.publicReason==='DASHBOARD_POINTER_UNVERIFIED');
});

test('private-only proof fails before reading private content for invalid or changed restricted access',async()=>{
 for(const h of [
   privateOnlyHarness({extraGrant:true}),privateOnlyHarness({extraViewer:true}),
   privateOnlyHarness({missingOwner:true}),privateOnlyHarness({wrongRoleSecret:true})
 ]){
   await assert.rejects(()=>run({...h,nowMs:NOW,scope:'private-only'}),err=>{
     assert.equal(err.publicReason,'PRIVATE_REVIEW_ACCESS_UNVERIFIED');
     assert.doesNotMatch(JSON.stringify(err),/777777777777/);
     return true;
   });
   assert.ok(!h.calls.some(c=>c.url.includes('/messages/')));
 }
});

test('private-only proof rejects missing encrypted pointer, wrong owner or stale actual projection and cannot claim full delivery',async()=>{
 for(const h of [
   privateOnlyHarness({privatePointer:false}),
   privateOnlyHarness({privateOwner:'777777777777777799'}),
   privateOnlyHarness({mutatePrivate:e=>({...e,description:'SECRET_WRONG_PRIVATE'})})
 ]){
   await assert.rejects(()=>run({...h,nowMs:NOW,scope:'private-only'}),err=>{
     assert.equal(err.publicReason,'PRIVATE_REVIEW_READBACK_UNVERIFIED');
     assert.doesNotMatch(JSON.stringify(err),/SECRET_WRONG_PRIVATE|777777777777/);
     return true;
   });
   assert.ok(!h.calls.some(c=>c.url.includes('/channels/'+CHANNEL)));
 }
});

test('existing workflow checks restricted-only after persistence and retains the overall failure gate',()=>{
 const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/leadership-dashboard.yml'),'utf8');
 const persist=workflow.indexOf('Persist dashboard message IDs');
 const fallback=workflow.indexOf('Independently verify restricted review when Event team delivery is blocked');
 const gate=workflow.indexOf('Require verified Event access before claiming successful publication');
 assert.ok(persist>=0&&fallback>persist&&gate>fallback);
 const block=workflow.slice(fallback,gate);
 assert.match(block,/if: github\.event_name != 'workflow_run' && steps\.publish\.outputs\.event_access != 'verified' && steps\.publish\.outputs\.private_review_access == 'verified'/);
 assert.match(block,/KINGS_EVENT_REVIEW_DISCORD_ROLE_IDS: \$\{\{ secrets\.KINGS_EVENT_REVIEW_DISCORD_ROLE_IDS \}\}/);
 assert.match(block,/run: node event-review-dashboard-readonly-proof\.js --private-only/);
 assert.match(workflow.slice(gate),/if: github\.event_name != 'workflow_run' && \(steps\.publish\.outputs\.event_access != 'verified' \|\| steps\.publish\.outputs\.private_review_access != 'verified'\)/);
 assert.match(workflow.slice(gate),/exit 1/);
});
