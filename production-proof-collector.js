'use strict';

const fs = require('fs');
const path = require('path');
const {evaluateMonthlyProof,VERIFIED}=require('./monthly-recurring-proof');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const OUTPUT = path.join(ROOT, 'output');

function read(file) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
function validExisting(file, status) {
  const value = read(file);
  return value && value.version === 1 && value.status === status && !Number.isNaN(Date.parse(value.verifiedAt || '')) ? value : null;
}

function collectWeekly() {
  const proofFile = path.join(DATA, 'hr-weekly-live-proof.json');
  const existing = validExisting(proofFile, 'VERIFIED-LIVE-HR-WEEKLY');
  if (existing) return { mode: 'weekly', status: existing.status, reused: true, proof: existing };

  const report = read(path.join(OUTPUT, 'weekly-reports-verification.json'));
  if (!report) throw new Error('weekly-reports-verification.json is missing.');
  const ready = Boolean(
    report.healthy === true &&
    report.driverManagement?.completeCoverageForTargetWeek === true &&
    report.hrWeekly?.expectedForTargetWeek === true &&
    report.hrWeekly?.statePublished === true &&
    report.hrWeekly?.discordPostFound === true &&
    report.hrWeekly?.verificationMode === 'historical-period-visible' &&
    report.legacyWeeklySuppressed?.hr !== true &&
    report.hrWeekly?.messageId
  );
  if (!ready) return {
    mode: 'weekly',
    status: 'PENDING-LIVE-HR-WEEKLY',
    reason: report.hrWeekly?.expectedForTargetWeek ? 'waiting-for-successful-hr-publication' : 'waiting-for-first-complete-coverage-week',
    targetWeek: report.targetWeek || null
  };

  const proof = {
    version: 1,
    status: 'VERIFIED-LIVE-HR-WEEKLY',
    targetWeek: report.targetWeek,
    discordChannelId: report.channelResolution?.hr?.id || null,
    discordMessageId: String(report.hrWeekly.messageId),
    statePublished: true,
    verifiedAt: new Date().toISOString()
  };
  write(proofFile, proof);
  return { mode: 'weekly', status: proof.status, reused: false, proof };
}

function collectMonthly() {
  const proofFile = path.join(DATA, 'monthly-live-proof.json');
  const existing = validExisting(proofFile, 'VERIFIED-LIVE-MONTHLY-2026-09');
  if (existing) return { mode: 'monthly', status: existing.status, reused: true, proof: existing };

  const report = read(path.join(OUTPUT, 'monthly-report-verification.json'));
  if (!report) throw new Error('monthly-report-verification.json is missing.');
  const isSeptember = report.targetMonth?.key === '2026-09';
  const ready = Boolean(
    isSeptember &&
    report.phase === 'post-publish' &&
    report.healthy === true &&
    report.state?.published === true &&
    Number(report.discord?.officialReportMatches) === 1 &&
    report.discord?.messageId
  );
  if (!ready) return {
    mode: 'monthly',
    status: 'PENDING-LIVE-MONTHLY-2026-09',
    reason: isSeptember ? 'waiting-for-successful-september-publication' : 'september-proof-window-not-current-and-no-accepted-proof-yet',
    targetMonth: report.targetMonth || null,
    phase: report.phase || null
  };

  const proof = {
    version: 1,
    status: 'VERIFIED-LIVE-MONTHLY-2026-09',
    targetMonth: report.targetMonth,
    discordWebhookId: String(report.discord.webhookId),
    discordChannelId: String(report.discord.channelId),
    discordMessageId: String(report.discord.messageId),
    officialReportMatches: 1,
    stateEntry: report.state.entry || null,
    verifiedAt: new Date().toISOString()
  };
  write(proofFile, proof);
  return { mode: 'monthly', status: proof.status, reused: false, proof };
}

// Repeatable monthly proof, stored per month; preserves historic September
// 2026 one-off acceptance record and prevents overwriting any accepted month.
function collectMonthlyRecurring() {
  const report = read(path.join(OUTPUT,'monthly-report-verification.json'));
  if (!report) throw Error('monthly-report-verification.json is missing.');
  const result = evaluateMonthlyProof(report);
  if (result.status !== VERIFIED) return {
    mode:'monthly-recurring',status:result.status,reason:result.reason,
    targetMonth:report.targetMonth || null
  };
  const key = result.proof.targetMonth.key;
  const proofPath = path.join(DATA,'monthly-live-proofs',key+'.json');
  const prior = read(proofPath);
  if (prior) {
    if (prior.version !== 1 || prior.status !== VERIFIED ||
        prior.targetMonth?.key !== key ||
        prior.discordChannelId !== result.proof.discordChannelId ||
        prior.discordWebhookId !== result.proof.discordWebhookId ||
        prior.discordMessageId !== result.proof.discordMessageId ||
        prior.stateEntryKey !== key) {
      throw Error('Monthly proof conflicts with an earlier accepted monthly record.');
    }
    return {mode:'monthly-recurring',status:VERIFIED,reused:true,proof:prior};
  }
  write(proofPath,result.proof);
  return {mode:'monthly-recurring',status:VERIFIED,reused:false,proof:result.proof};
}


function currentConvoyEvidence(report, nowMs=Date.now()) {
  if (!report || report.version!==1 ||
      report.mode!=='read-only-verification' ||
      !Number.isSafeInteger(nowMs) || nowMs<=0 ||
      !Array.isArray(report.entries) || !report.summary ||
      typeof report.checkedAt!=='string') return false;
  const age=nowMs-Date.parse(report.checkedAt);
  if (!Number.isFinite(age) || age < -60*1000 || age > 20*60*1000 ||
      report.summary.errors!==0 || report.summary.duplicates!==0 ||
      report.summary.missingInWindow!==0 ||
      !Number.isSafeInteger(report.summary.inWindow) ||
      report.summary.inWindow<1) return false;
  const inWindow=report.entries.filter(row=>row?.state==='in-window');
  return inWindow.length===report.summary.inWindow &&
    report.summary.verifiedInWindow===inWindow.length &&
    inWindow.every(row=>
      row.verified===true && row.announcementFound===true &&
      row.announcementMatches===1 &&
      /^\d{17,22}$/.test(String(row.announcementMessageId||'')));
}

function collectConvoy() {
  const proofFile = path.join(DATA, 'public-convoy-live-proof.json');
  const report = read(path.join(OUTPUT, 'kings-convoy-announcement-verification.json'));
  if (!report) throw new Error('kings-convoy-announcement-verification.json is missing.');
  const currentLiveObservation=currentConvoyEvidence(report);
  const existing = validExisting(proofFile, 'VERIFIED-LIVE-PUBLIC-CONVOY-35810');
  // Preserve accepted historical evidence without claiming a new live event.
  if (existing) return {
    mode:'convoy',
    status:currentLiveObservation
      ?'CURRENT-RUN-UNIQUE-ANNOUNCEMENT-OBSERVED'
      :'HISTORICAL-PROOF-ONLY',
    reused:true, historicalStatus:existing.status,
    currentLiveObservation, proof:existing
  };

  const entry = (report.entries || []).find((item) => String(item.eventId || '') === '35810');
  const ready = Boolean(
    currentLiveObservation &&
    entry && entry.announcementFound===true &&
    entry.announcementMatches===1 && entry.verified===true &&
    entry.state==='in-window' && entry.announcementMessageId &&
    report.bot?.id && report.announcementChannel?.id
  );
  if (!ready) return {
    mode:'convoy',
    status:currentLiveObservation
      ?'CURRENT-RUN-UNIQUE-ANNOUNCEMENT-OBSERVED'
      :'PENDING-CURRENT-ANNOUNCEMENT-EVIDENCE',
    currentLiveObservation,
    reason:currentLiveObservation
      ?'legacy-event-35810-proof-not-generated'
      :'no-current-verifiable-in-window-event'
  };
  const proof={
    version:1,status:'VERIFIED-LIVE-PUBLIC-CONVOY-35810',
    eventId:35810,name:entry.name,
    meetingAt:entry.meetingAt,windowOpensAt:entry.windowOpensAt,
    verificationState:entry.state,
    discordMessageId:String(entry.announcementMessageId),
    discordChannelId:String(report.announcementChannel.id),
    discordBotId:String(report.bot.id),
    verifiedAt:new Date().toISOString()
  };
  write(proofFile,proof);
  return {mode:'convoy',status:'CURRENT-RUN-UNIQUE-ANNOUNCEMENT-OBSERVED',
    currentLiveObservation:true,historicalStatus:proof.status,reused:false,proof};
}

function main() {
  const mode = String(process.argv[2] || '').trim().toLowerCase();
  let result;
  if (mode === 'weekly') result = collectWeekly();
  else if (mode === 'monthly') result = collectMonthly();
  else if (mode === 'monthly-recurring') result = collectMonthlyRecurring();
  else if (mode === 'convoy') result = collectConvoy();
  else throw new Error('Usage: node production-proof-collector.js <weekly|monthly|monthly-recurring|convoy>');

  const reportFile = path.join(OUTPUT, `production-proof-${mode}.json`);
  write(reportFile, { version: 1, checkedAt: new Date().toISOString(), ...result });
  console.log(`Production proof collector (${mode}): ${result.status}`);
  if (result.reason) console.log(`Reason: ${result.reason}`);
}

if (require.main === module) {
  try { main(); } catch (error) {
    console.error('Production proof collector failed: SOURCE_OR_PROOF_UNVERIFIED');
    process.exitCode = 1;
  }
}
module.exports={currentConvoyEvidence,collectConvoy};
