'use strict';
// Pure Event dashboard projection, shared by the existing publisher and its
// independent GET-only verifier. No filesystem, network or Discord writes here.
const {trustedEventObservation,renderEventRepairQueue}=require('./event-leadership-observation');
const {periodDashboard}=require('./event-durable-history');
const {renderInvitationDashboardSource,renderInvitationRepairQueue}=require('./event-invitation-tracker-source');
const {observeOperations,renderOperationsWorklist}=require('./event-operations-staff-triage');
const {renderReviewSummary,renderPrivateReviewTokens}=require('./event-operations-manual-review-state');
const {renderReviewAgenda}=require('./event-history-review-agenda');
const {renderEventReviewCommandGuide}=require('./event-review-command-guide');
const {fitEventEmbed}=require('./kings-leadership-embed-budget');
const KINGS_BLUE=0x182dff;
function latest(list) {return Array.isArray(list)&&list.length?list[list.length-1]:null;}
function fmtKey(key) {return key||'n/a';}
function field(name,value) {return {name,value:value||'No data available.',inline:false};}

function buildEventEmbed(state, key, now = Date.now()) {
  state=state||{};
  const observed=trustedEventObservation(state.eventSourceObservation,now);
  const operations=observeOperations({eventSourceObservation:state.eventSourceObservation,
    invitationSourceObservation:state.invitationSourceObservation,nowMs:now});
  const w=latest(state.weeklyReports);
  const m=latest(state.monthlyReports);
  const periods=periodDashboard(state,now);
  const compactField=(name,value)=>({...field(name,value),inline:true});
  const refreshed=observed
    ? '<t:'+Math.floor(Date.parse(observed.observedAt)/1000)+':R>'
    : null;
  const sourceLine=observed
    ? 'Reconciled '+refreshed+' · Tracked **'+observed.tracked+'**\n'+
      'Scheduled **'+observed.scheduled+'** · Ready **'+observed.readyForApproval+
      '** · Needs info **'+observed.needsInformation+'** · Completed **'+
      observed.completed+'** (source status).'
    : 'Unavailable — Event source missing or stale. Counts are not zero.';
  const calendarLine=observed
    ? 'Next 12 months: unclassified **'+observed.futureUnclassified+
      '** · days to review **'+observed.futureDaysRequiringReview+'**.\n'+
      'Past 24 months: months with claims **'+observed.historyMonthsWithClaims+
      '/24** · no claims **'+observed.historyMonthsWithoutClaims+
      '** · undated **'+observed.historyUndatedClaims+'**. Coverage unverified.'
    : 'Calendar and historical coverage unverified. No available slots certified.';
  const historyEvidenceLine=observed
    ? 'past Center outcomes unclear **'+observed.historyPastCenterOutcomeUnresolved+
      '** · frozen Legacy claims requiring original Staff records **'+
      observed.historyLegacyEvidencePending+'** · future dated Legacy holds requiring review **'+
      observed.historyFutureLegacyHoldReview+'**.\n'+
      'Source claims: Center **'+observed.historyCenterClaims+'** · Legacy **'+
      observed.historyLegacyClaims+'** · read errors **'+observed.historyReadErrors+
      '**. Historical decisions NOT verified. No free slots certified.'
    : 'Unavailable — original Event History source is missing or stale; do not interpret absent records as no confirmed events.';
  const capacityLine=observed
    ? 'UTC: **3 total/day** · **30 Partner/month** · **30 External/month** · Kings no monthly cap.\n'+
      'Days above 3 **'+observed.futureDaysOverDailyLimit+
      '** · Partner months above 30 **'+observed.futurePartnerMonthsOver30+
      '** · External months above 30 **'+observed.futureExternalMonthsOver30+
      '** · UTC days with departures <2h apart **'+observed.futureDaysWithShortDepartureGap+
      '**. Warning only. No free slots certified. See Convoy Overview for monthly counts.'
    : 'Unavailable — no recent reconciled capacity source. Never infer an empty calendar or available bookings.';
  const invitationLine=renderInvitationDashboardSource(state.invitationSourceObservation,now);
  return fitEventEmbed({
    title: '📅 Kings Event Leadership Dashboard',
    description: 'Internal event planning & Staff review. Source counts are not approvals or confirmed free slots. Verified convoy attendance/history remains a separate statistics dataset.',
    color: KINGS_BLUE,
    fields: [
      field('🔵 Live Overview',sourceLine),
      // Put next human tasks and real review progress before diagnostic
      // details, while preserving every existing verified source check.
      field('🎯 Next Staff Step', observed
        ? 'Review **'+observed.readyForApproval+'** ready entries; complete **'+
          observed.needsInformation+'** missing-info entries. Follow Review Order and private codes below.'
        : 'Validate the original Event source first. Unavailable data are not an empty calendar.'),
      field('🔧 Original Records to Fix',renderEventRepairQueue(state,now)),
      field('🔧 Original Records — UTC departure',renderEventRepairQueue(state,now,'dates')),
      field('📝 Event Operations — Manual Staff Progress',renderReviewSummary(state,now)),
      field('🔐 Event Operations — Private Review Codes',
        renderPrivateReviewTokens(state,String(key),now)),
      field('💬 Event Operations — Discord Staff Commands',
        renderEventReviewCommandGuide(state)),
      field('⏱️ Event Operations — Review Order',
        'Source-data alerts, not Staff progress. A BLOCKED source can still be under manual review.\n'+
          renderOperationsWorklist(operations)),
      field('🗓️ Calendar / History — Source Review',calendarLine),
      field('📊 Event Capacity — Advisory Review',capacityLine),
      field('🧾 Event History — Decision Evidence Review',historyEvidenceLine),
      field('🗂️ Event History — Priority Months',
        observed?renderReviewAgenda(observed.reviewAgenda):
          'Unavailable — a fresh reconciled Event source is required.'),
      field('✉️ Invitation Tracker — Source Review',invitationLine),
      ...(state.invitationRepairQueue?[field('🔧 Invitation Records to Fix',renderInvitationRepairQueue(state,now))]:[]),
      compactField('🟣 Last Completed Week', periods?.week || (state.durableEventHistory ? 'Current period source unavailable or stale.' : w ? fmtKey(w.key)+'\nTracked **'+w.realConvoys+'** · Scheduled **'+w.scheduled+'** · Ready **'+w.ready+'** · Needs info **'+w.needsInfo+'** · Changes **'+w.changes+'**' : 'No verified weekly report yet.')),
      compactField('👑 Last Completed Month', periods?.month || (state.durableEventHistory ? 'Current period source unavailable or stale.' : m ? fmtKey(m.key)+'\nCounted **'+m.counted+'** · Completed **'+m.completed+'** · Cancelled **'+m.cancelled+'** · Scheduled **'+m.scheduled+'** · Needs info **'+m.needsInfo+'**' : 'No verified monthly report yet.'))
    ],
    footer: { text: 'Kings Logistics • Event Leadership • Internal operations' },
    timestamp: new Date(now).toISOString()
  });
}

module.exports={buildEventEmbed};
