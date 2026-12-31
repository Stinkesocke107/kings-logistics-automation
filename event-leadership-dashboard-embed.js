'use strict';
// Pure Event dashboard projection, shared by the existing publisher and its
// independent GET-only verifier. No filesystem, network or Discord writes here.
const {trustedEventObservation,renderEventRepairQueue}=require('./event-leadership-observation');
const {periodDashboard}=require('./event-durable-history');
const {renderInvitationDashboardSource,renderInvitationRepairQueue}=require('./event-invitation-tracker-source');
const {observeOperations,operationsWorklist,WORK_LABELS}=require('./event-operations-staff-triage');
const {reviewSummary,renderPrivateReviewTokens}=require('./event-operations-manual-review-state');
const {trustedReviewAgenda,CODES}=require('./event-history-review-agenda');
const {renderEventReviewCommandGuide}=require('./event-review-command-guide');
const {fitEventEmbed}=require('./kings-leadership-embed-budget');
const {validateDiagnosis}=require('./event-leadership-state');
const {GUILD}=require('./event-invitation-tracker-source');
const {trusted:trustedLivePlanning}=require('./event-live-planning');
const ATTACHMENT_FIELD='📎 Original attachments — private follow-up';
const KINGS_BLUE=0x182dff;
function latest(list) {return Array.isArray(list)&&list.length?list[list.length-1]:null;}
function fmtKey(key) {return key||'n/a';}
function field(name,value) {return {name,value:value||'No data available.',inline:false};}

function renderOperationalReviewSummary(state,now){
  const s=reviewSummary(state,now);
  if(!s.valid)return 'Unavailable — authorized review source not verified.';
  return 'Team review only — no automatic Event approvals. Items **'+s.active+'** · In review **'+s.inReview+
    '** · Missing evidence **'+s.needsEvidence+'** · Checked **'+s.staffChecksRecorded+
    '** · Recheck **'+s.recheck+'**.\nStarting a review does not clear a BLOCKED source. Authorized reviewers use Event Operations.';
}
function renderDiagnosis(d){
 validateDiagnosis(d);
 const labels={'stable-mismatch':'same wrong-size CDN bytes; request original file','changed-response':'changed CDN response; original unverified',
  'size-match-recheck':'declared size now matches; fresh full backup still required','source-changed':'original message or declaration changed; verify manually',
  'source-unavailable':'live source unavailable; verify manually'};
 return 'Checked <t:'+Math.floor(Date.parse(d.observedAt)/1000)+':R>. Original evidence only; no automatic cleanup.\n'+d.rows.map((r,i)=>
  (i+1)+'. [Original message](https://discord.com/channels/'+GUILD+'/'+r.threadId+'/'+r.messageId+') · attachment #'+r.attachmentIndex+
  ' · '+r.declaredBytes+' B declared / '+r.archivedBytes+' B archived · '+labels[r.status]).join('\n');
}

function buildEventPrivateReviewEmbed(state,key,now=Date.now()){
  const progress=reviewSummary(state,now);
  const counts=progress.valid?'Review items **'+progress.active+'** · In progress **'+progress.inReview+'** · Missing evidence **'+progress.needsEvidence+'** · Checked **'+progress.staffChecksRecorded+'** · Recheck **'+progress.recheck+'**.'+(progress.noLongerActive?' Earlier items no longer active **'+progress.noLongerActive+'**.':''):'Unavailable — protected Staff review journal is invalid.';
  return fitEventEmbed({
    title:'🔐 Kings Event Operations — Authorized Review',
    description:'Private review checklist. Check the original record, then use the matching command. No Event approval or booking is made here.',
    color:KINGS_BLUE,
    fields:[
      field('📝 Event Operations — Manual Staff Progress',counts),
      field('🔐 Event Operations — Private Review Codes',renderPrivateReviewTokens(state,String(key),now)),
      field('💬 Event Operations — Discord Staff Commands',renderEventReviewCommandGuide(state)),
      ...(state?.originalAttachmentDiagnosis?[field(ATTACHMENT_FIELD,renderDiagnosis(state.originalAttachmentDiagnosis))]:[])
    ],
    footer:{text:'Kings Logistics • Event Operations • Authorized review'},
    timestamp:new Date(now).toISOString()
  });
}
function buildEventEmbed(state, key, now = Date.now(), livePlanning) {
  state=state||{};
  const observed=trustedEventObservation(state.eventSourceObservation,now);
  const live=trustedLivePlanning(livePlanning,now);
  const active=live||observed;
  const liveInvitationScope=live?.version>=3;
  const liveInvitation=liveInvitationScope?live.invitation:null;
  // Do not blend historical observations into a failed current scan.
  const invitationObservation=liveInvitationScope?liveInvitation?.observation:state.invitationSourceObservation;
  const followUp=liveInvitation?.followUp;
  const operations=observeOperations({eventSourceObservation:state.eventSourceObservation,
    invitationSourceObservation:invitationObservation,
    invitationFollowUp:liveInvitationScope?(followUp?followUp.pending+followUp.notRecorded:null):undefined,nowMs:now});
  const w=latest(state.weeklyReports);
  const m=latest(state.monthlyReports);
  const periods=periodDashboard(state,now);
  const compactField=(name,value)=>({...field(name,value),inline:true});
  const refreshed=observed
    ? '<t:'+Math.floor(Date.parse(observed.observedAt)/1000)+':R>'
    : null;
  const sharedStamp=live?'<t:'+Math.floor(Date.parse(live.sourceAt)/1000)+':R>':null;
  const sourceLine=active
    ? (live?'Shared Convoy/Calendar source '+sharedStamp:
      'Reconciled '+refreshed+' — live source unavailable')+
      ' · Tracked **'+active.tracked+'**\n'+
      'Scheduled **'+active.scheduled+'** · Ready **'+active.readyForApproval+
      '** · Needs info **'+active.needsInformation+'** · Completed **'+
      active.completed+'** (source status).'+
      (live?.version>=4?'\n'+require('./convoy-participation').participationPlanText(live.participationPlan):'')
    : 'Unavailable — Event source missing or stale. Counts are not zero.';
  const agenda=observed?.reviewAgenda;
  const first=trustedReviewAgenda(agenda)&&agenda.length?agenda[0]:null;
  const historyEvidenceLine=observed
    ? 'Last 24 months: months with claims **'+observed.historyMonthsWithClaims+'/24** · undated **'+observed.historyUndatedClaims+'**.\n'+
      'past Center outcomes unclear **'+observed.historyPastCenterOutcomeUnresolved+'** · frozen Legacy claims requiring original Staff records **'+observed.historyLegacyEvidencePending+'** · future dated Legacy holds requiring review **'+observed.historyFutureLegacyHoldReview+'**.\n'+
      (first?'First review: '+(first.utcMonth||'Undated')+' — '+CODES[first.code]+'.\n':'')+
      'Historical decisions NOT verified. No free slots certified. Source '+refreshed+'.'
    : 'Unavailable — historical evidence not verified.';
  const capacityLine=(active
    ? (live?'Shared generation '+sharedStamp+' · warning ledger reconciled **'+live.currentNotices+'**.\n':'Last review '+refreshed+'; shared live source unavailable.\n')+
      'Next 12 months: days over limit **'+active.futureDaysOverDailyLimit+'** · Partner months above 30 **'+active.futurePartnerMonthsOver30+'** · External months above 30 **'+active.futureExternalMonthsOver30+'** · UTC days with departures <2h apart **'+active.futureDaysWithShortDepartureGap+'**.\nUnclassified **'+active.futureUnclassified+'** · days to review **'+active.futureDaysRequiringReview+'**.'
    : 'Unavailable — current calendar not verified. No available slots certified.')+
    '\n**Limits (UTC):** 3 total/day · 30 Partner/month · 30 External/month · Kings: no monthly cap · departures under 120 minutes need review. No free slots certified.';
  const tasks=operationsWorklist(operations);
  const next=tasks.slice(0,7).map(item=>'• '+WORK_LABELS[item.code]+(item.count===null?'':' (**'+item.count+'**)'));
  const invitationLine=liveInvitationScope
    ? liveInvitation
      ? 'Shared-run Tracker scan <t:'+Math.floor(Date.parse(invitationObservation.observedAt)/1000)+':R> (5-min target).\n'+
        renderInvitationDashboardSource(invitationObservation,now)+'\n'+
        (followUp?'Non-completed tagged threads: pending **'+followUp.pending+
          '** · not recorded / conflicting **'+followUp.notRecorded+
          '**. Excludes completed and unknown-tag threads.':
          'Current follow-up unavailable — verify lifecycle tags.')
      : 'Unavailable — current shared-run Invitation Tracker scan failed or expired; no current counts certified. Review the existing Tracker forum.'
    : renderInvitationDashboardSource(invitationObservation,now);
  const invitationRepairLine=(liveInvitationScope?'Separate original-record review (not the current live scan).\n':'')+
    renderInvitationRepairQueue(state,now);
  return fitEventEmbed({
    title: '📅 Kings Event Leadership Dashboard',
    description: 'Check the next steps, fix missing records and keep the Convoy Center / Invitation Tracker updated. Source counts are not approvals or available slots. Verified convoy attendance/history remains a separate statistics dataset.',
    color: KINGS_BLUE,
    fields: [
      field('🔵 Live Overview',sourceLine),
      // Put next human tasks and real review progress before diagnostic
      // details, while preserving every existing verified source check.
      field('🎯 Next Staff Step', (active
        ? 'Ready for review **'+active.readyForApproval+'** · Missing info **'+active.needsInformation+'**.'
        : 'Validate the original Event source first. Unavailable data are not an empty calendar.')+
        (next.length?'\nSource-data alerts, not Staff progress:\n'+next.join('\n'):'')+(tasks.length>next.length?'\n+'+(tasks.length-next.length)+' further review categories.':'')+
        '\nFix original records first. Starting a review does not clear a BLOCKED source.'),
      field('🔧 Original Records to Fix',renderEventRepairQueue(state,now)),
      field('🔧 Original Records — UTC departure',renderEventRepairQueue(state,now,'dates')),
      field('📝 Event Operations — Manual Staff Progress',renderOperationalReviewSummary(state,now)),
      field('📊 Event Capacity — Advisory Review',capacityLine),
      field('🧾 Event History — Decision Evidence Review',historyEvidenceLine),
      field('✉️ Invitation Tracker — Source Review',invitationLine),
      ...(state.invitationRepairQueue?[field('🔧 Invitation Records to Fix',invitationRepairLine)]:[]),
      compactField('🟣 Last Completed Week', periods?.week || (state.durableEventHistory ? 'Current period source unavailable or stale.' : w ? fmtKey(w.key)+'\nTracked **'+w.realConvoys+'** · Scheduled **'+w.scheduled+'** · Ready **'+w.ready+'** · Needs info **'+w.needsInfo+'** · Changes **'+w.changes+'**' : 'No verified weekly report yet.')),
      compactField('👑 Last Completed Month', periods?.month || (state.durableEventHistory ? 'Current period source unavailable or stale.' : m ? fmtKey(m.key)+'\nCounted **'+m.counted+'** · Completed **'+m.completed+'** · Cancelled **'+m.cancelled+'** · Scheduled **'+m.scheduled+'** · Needs info **'+m.needsInfo+'**' : 'No verified monthly report yet.'))
    ],
    footer: { text: 'Kings Logistics • Event Leadership • Internal operations' },
    timestamp: new Date(now).toISOString()
  },{preserveLive:Boolean(live)});
}

module.exports={buildEventEmbed,buildEventPrivateReviewEmbed,renderOperationalReviewSummary};
