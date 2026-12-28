'use strict';
// Kings Monthly Awards: human-operated, public-safe cycle checklist only.
// This source NEVER chooses winners, stores candidate identities, changes
// Discord roles or publishes awards. Private nominations stay with Staff.
const defaultCatalog=()=>require('./data/awards-catalog.json');
const {previousClosedUtcMonth}=require('./kings-non-event-contracts');
const EXPECTED=Object.freeze([
  'driver-of-the-month','staff-of-the-month',
  'recruiter-of-the-month','photo-of-the-month'
]);
const CATALOG_CONTRACT=Object.freeze([['Driver of the Month','driver'],['Staff of the Month','staff'],['Recruiter of the Month','recruiter'],['Photo of the Month','photo']]);
const STAGES=Object.freeze([
  'REVIEW_ORIGINAL_SOURCES','REVIEW_NOMINATIONS',
  'CHECK_CONFLICTS_AND_ELIGIBILITY','HUMAN_LEADERSHIP_DECISION',
  'VERIFY_PUBLIC_ANNOUNCEMENT','PRIVATE_ARCHIVE_AND_HANDOVER'
]);
const EVIDENCE=Object.freeze({
  'driver-of-the-month':'Verified Driver contributions and engagement; no mileage or inactivity quota.',
  'staff-of-the-month':'Verified team contributions across Staff and every Leadership level; no retired High Staff category.',
  'recruiter-of-the-month':'Verified confirmed first Driver admission only; exclude returning Drivers, unverified invites and spam.',
  'photo-of-the-month':'Original photo eligibility, consent/usage rights and recognition of the selected winning livery.'
});
const PRIVATE_SOURCE_REVIEW=Object.freeze({
  'driver-of-the-month':'Confirmed Kings Driver status and genuine community contributions within the UTC award month. No inactivity penalty or minimum distance.',
  'staff-of-the-month':'Actual authorized Staff contributions, including all Leadership levels; human review of conflicts and duplicate evidence.',
  'recruiter-of-the-month':'One confirmed first Driver admission per unique original decision in private HR Leadership evidence. Exclude returners, duplicate grants, unverified invites and spam. Founder & CEO, Head of HR and HR Manager review the original record.',
  'photo-of-the-month':'Original eligible photo submission in the UTC award month, verified creator consent/usage rights, approved winning photo and matching livery recognition.'
});
function assertCatalog(value=defaultCatalog()){
  if(!value||value.mode!=='manual-recognition-only'||
     !Array.isArray(value.awards)||value.awards.length!==4||
     value.awards.some((a,i)=>a?.id!==EXPECTED[i]||a.name!==CATALOG_CONTRACT[i][0]||a.scope!==CATALOG_CONTRACT[i][1]||
       a.cadence!=='monthly'||a.assignment!=='human-leadership-only')||
     value.awards[1].includesLeadership!==true||
     value.awards[3].winningLiveryRecognition!==true)
    throw Error('Kings Monthly Awards catalog must preserve four human-only awards');
  return value;
}
function monthBounds(month){
  if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw Error('Month must be YYYY-MM');
  const [y,m]=month.split('-').map(Number);
  if(y<2020||y>2100)throw Error('Invalid Kings Awards month');
  const start=new Date(Date.UTC(y,m-1,1));
  const end=new Date(Date.UTC(y,m,1));
  return {month,startUtc:start.toISOString(),endExclusiveUtc:end.toISOString()};
}
function monthlyAwardsReview(month,value=defaultCatalog(),now=new Date()){
  assertCatalog(value);
  const period=monthBounds(month);
  const observed=new Date(now).getTime();
  if(!Number.isFinite(observed)||now===null)throw Error('Invalid UTC clock');
  const periodStatus=observed<Date.parse(period.startUtc)?'NOT_STARTED':
    observed<Date.parse(period.endExclusiveUtc)?'OPEN':'CLOSED';
  const reviewStatus=periodStatus==='CLOSED'?'HUMAN_REVIEW_PENDING':periodStatus==='OPEN'?'PREPARATION_ONLY':'NOT_STARTED';
  const stageStatus=(code,index)=>periodStatus==='CLOSED'?'PENDING_AUTHORIZED_REVIEW':
    periodStatus==='NOT_STARTED'?'BLOCKED_UNTIL_UTC_MONTH_START':
    index<3?'PENDING_AUTHORIZED_PREPARATION':'BLOCKED_UNTIL_UTC_MONTH_CLOSED';
  const awards=value.awards.map(a=>Object.freeze({
    id:a.id,name:a.name,owner:'Human Kings Leadership',
    status:reviewStatus,
    evidenceToReview:EVIDENCE[a.id],
    privateSourceReview:PRIVATE_SOURCE_REVIEW[a.id],
    includesLeadership:a.id==='staff-of-the-month',
    winningLiveryRecognition:a.id==='photo-of-the-month',
    steps:Object.freeze(STAGES.map((code,index)=>Object.freeze({
      code,status:stageStatus(code,index)
    })))
  }));
  return Object.freeze({
    version:1,mode:'MANUAL_REVIEW_ONLY',...period,periodStatus,reviewStatus,
    publicationGate:periodStatus==='CLOSED'?'AUTHORIZED_HUMAN_REVIEW_REQUIRED':'UTC_MONTH_NOT_CLOSED',
    publicationAuthorized:false,
    awards:Object.freeze(awards),
    winnersSelected:false,originalEvidenceVerified:false,
    privateNominationsStored:false,discordMessagesSent:0,
    rolesChanged:0,automaticAwardsGranted:0,
    pendingTeamApproval:true,pendingCeoFinalApproval:true
  });
}
function renderReview(month,now=new Date()){
  const r=monthlyAwardsReview(month,defaultCatalog(),now);
  const lines=[
    '# Kings Logistics — Monthly Awards private Staff checklist',
    'UTC month: '+r.month+' | Period: '+r.periodStatus+' | Review status: '+r.reviewStatus,
    'Period: '+r.startUtc+' to '+r.endExclusiveUtc+' (exclusive)',
    r.periodStatus==='CLOSED'?'Closed month: original evidence, authorized decisions, publication and archive remain pending.':
      'Do not select a final winner or publish before the UTC month closes. Preparation only after month start.',
    '',
    'No candidate names or decisions belong in a public GitHub report.',
    ''
  ];
  for(const a of r.awards){
    lines.push('## '+a.name,
      'Check original sources: '+a.evidenceToReview,
      'Private evidence: '+a.privateSourceReview,
      ...a.steps.map(step=>'- [ ] '+step.code.replaceAll('_',' ').toLowerCase()+' — '+step.status.replaceAll('_',' ').toLowerCase()),
      '');
  }
  lines.push('Winners, publication and award archives require actual authorized human decisions.',
    'Never automatically assign roles, choose recipients, publish names or create discontinued award categories.');
  return lines.join('\n')+'\n';
}
if(require.main===module){
  try{const now=new Date();process.stdout.write(renderReview(process.argv[2]||previousClosedUtcMonth(now),now));}
  catch{console.error('Kings Monthly Awards: REVIEW_UNAVAILABLE');process.exitCode=1;}
}
module.exports={EXPECTED,STAGES,assertCatalog,monthBounds,monthlyAwardsReview,renderReview};
