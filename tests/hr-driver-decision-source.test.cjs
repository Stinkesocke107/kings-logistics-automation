'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {parseDriverIdentityRecord}=require('../driver-identity-register');
const {
  HEADER,HEADER_V2,hrApproverRole,authorizedHrApprover,assertPrivateHrDecisionChannel,
  parseHrDecisionRecord,verifyHrDecisionMessages,verifiedRecruitingPeriod,auditCurrentHrDecisions
}=require('../hr-driver-decision-source');

const GUILD='1114967437788577792';
const OWNER='999000000000000001',MGR='999000000000000002',BOT='999000000000000003';
const A='123456789012345678',B='123456789012345679';
const MGT_ROLE='170000000000000002',DRIVER_ROLE='1204836048845410405';
const NOW=new Date('2026-11-21T19:00:00Z');
const roles=[
  {id:MGT_ROLE,name:'HR Management',permissions:'0'},
  {id:DRIVER_ROLE,name:'Kings Driver',permissions:'0'},
  {id:'170000000000000004',name:'External Partner',permissions:'0'},
  {id:'170000000000000005',name:'Kings Systems',permissions:'0',tags:{bot_id:BOT}}
];
const members=[
  {user:{id:MGR,bot:false},roles:[MGT_ROLE]},
  {user:{id:OWNER,bot:false},roles:[]},
  {user:{id:BOT,bot:true},roles:['170000000000000005']},
  {user:{id:A,bot:false},roles:[DRIVER_ROLE]},
  {user:{id:B,bot:false},roles:[DRIVER_ROLE]}
];
const channel={
  guild_id:GUILD,type:0,
  permission_overwrites:[
    {id:GUILD,type:0,deny:'1024',allow:'0'},
    {id:MGT_ROLE,type:0,deny:'0',allow:'1024'},
    {id:'170000000000000005',type:0,deny:'0',allow:'1024'}
  ]
};
const text=(discordId,decision='approved',admission='first',ticket='1777777777777777770')=>
  HEADER+'\ndiscord_id: '+discordId+'\ndecision: '+decision+
  '\nadmission: '+admission+'\nticket_id: '+ticket;
const message=(id,content,author=MGR,timestamp='2026-11-21T17:00:00Z')=>({
  id,content,author:{id:author,bot:false},timestamp,edited_timestamp:null,webhook_id:null
});
function identityRegister(){
  const i1=parseDriverIdentityRecord('discord_id: '+A+'\nkings_join_date: 2.2.2021',NOW);
  const i2=parseDriverIdentityRecord('discord_id: '+B+'\nkings_join_date: 14.11.2026',NOW);
  return {enabled:true,identities:new Map([[A,i1],[B,i2]]),
    records:new Map([[A,i1.joinedAt],[B,i2.joinedAt]])};
}

test('private HR decision records require exact version, fields, IDs and enum decisions',()=>{
  assert.equal(parseHrDecisionRecord('This HR channel contains a probation review'),null);
  const a=parseHrDecisionRecord(text(A,'approved','return'));
  assert.deepEqual(a,{discordId:A,decision:'approved',admission:'return',
    ticketId:'1777777777777777770'});
  assert.ok(Object.isFrozen(a));
  for(const invalid of [
    text(A,'accepted','return'),text(A,'approved','other'),
    text('wrong','approved','first'),text(A,'approved','first','not-a-ticket'),
    text(A,'approved','first')+'\nextra: private',
    HEADER+'\ndiscord_id: '+A+'\ndiscord_id: '+A+
      '\ndecision: approved\nadmission: first',
    HEADER+'\ndecision: approved'
  ])assert.throws(()=>parseHrDecisionRecord(invalid),/Invalid/);
});

test('only human HR Management/Head Management/CEO/owner can sign approval evidence',()=>{
  assert.equal(hrApproverRole({name:'HR Management'}),true);
  assert.equal(hrApproverRole({name:'Kings Head Management'}),true);
  assert.equal(hrApproverRole({name:'Kings CEO'}),true);
  assert.equal(hrApproverRole({name:'Events Management'}),false);
  assert.equal(hrApproverRole({name:'Kings Driver'}),false);
  assert.equal(authorizedHrApprover(MGR,members,roles,OWNER),true);
  assert.equal(authorizedHrApprover(A,members,roles,OWNER),false);
  assert.equal(authorizedHrApprover(BOT,members,roles,OWNER),false);
  assert.equal(authorizedHrApprover(OWNER,members,roles,OWNER),true);
});

test('private HR decision channel rejects everyone access, unrelated roles, members and administrator bypass',()=>{
  assert.equal(assertPrivateHrDecisionChannel(channel,GUILD,roles,members,OWNER,BOT),true);
  assert.throws(()=>assertPrivateHrDecisionChannel({
    ...channel,permission_overwrites:[{id:GUILD,type:0,deny:'0',allow:'1024'}]
  },GUILD,roles,members,OWNER,BOT),/deny View Channel/);
  assert.throws(()=>assertPrivateHrDecisionChannel({
    ...channel,permission_overwrites:[...channel.permission_overwrites,
      {id:'170000000000000004',type:0,allow:'1024',deny:'0'}]
  },GUILD,roles,members,OWNER,BOT),/unauthorized view-role/);
  assert.throws(()=>assertPrivateHrDecisionChannel({
    ...channel,permission_overwrites:[...channel.permission_overwrites,
      {id:A,type:1,allow:'1024',deny:'0'}]
  },GUILD,roles,members,OWNER,BOT),/unauthorized member/);
  assert.throws(()=>assertPrivateHrDecisionChannel(channel,GUILD,
    [...roles,{id:'170000000000000099',name:'External admin',permissions:'8'}],
    members,OWNER,BOT),/unrelated Discord administrators/);
});

test('later human return approval supersedes earlier first admission without erasing either private audit event',()=>{
  const first=message('1777777777777777771',text(A,'approved','first'),
    MGR,'2026-11-16T17:00:00Z');
  const returned=message('1777777777777777773',text(A,'approved','return'),
    MGR,'2026-11-21T17:00:00Z');
  const declined=message('1777777777777777772',text(B,'declined','first'),
    MGR,'2026-11-20T17:00:00Z');
  const evidence=verifyHrDecisionMessages([returned,declined,first],members,roles,OWNER,NOW);
  assert.equal(evidence.events.length,3);
  assert.equal(evidence.latest.get(A).admission,'return');
  const audited=auditCurrentHrDecisions([A,B],identityRegister(),evidence,NOW);
  assert.equal(audited.status,'requires-human-review');
  assert.equal(audited.approvedReturn,1);
  assert.equal(audited.approvedFirst,0);
  assert.equal(audited.conflictingDecisions,1);
  assert.equal(audited.noFormalDecisionEvidence,0);
  assert.equal(audited.originalIdentityRegistered,2);
  const aggregates=JSON.stringify(audited);
  for(const privateValue of [A,B,MGR,'1777777777777777771','2026-11-21T17']) {
    assert.equal(aggregates.includes(privateValue),false);
  }
});

test('existing registered Drivers without new HR records remain unverified, never implicitly approved or rejected',()=>{
  const evidence=verifyHrDecisionMessages([],members,roles,OWNER,NOW);
  const aggregate=auditCurrentHrDecisions([A,B],identityRegister(),evidence,NOW);
  assert.equal(aggregate.status,'partial-evidence');
  assert.equal(aggregate.noFormalDecisionEvidence,2);
  assert.equal(aggregate.approvedFirst,0);
  assert.equal(aggregate.approvedReturn,0);
  assert.equal(aggregate.conflictingDecisions,0);
});

test('invalid, edited, bot-written, unauthorized or untrusted HR entries fail closed',()=>{
  const msg=message('1777777777777777771',text(A));
  assert.throws(()=>verifyHrDecisionMessages([{...msg,edited_timestamp:NOW.toISOString()}],
    members,roles,OWNER,NOW),/trusted unedited/);
  assert.throws(()=>verifyHrDecisionMessages([{...msg,author:{id:BOT,bot:true}}],
    members,roles,OWNER,NOW),/trusted unedited/);
  assert.throws(()=>verifyHrDecisionMessages([{...msg,author:{id:A,bot:false}}],
    members,roles,OWNER,NOW),/trusted unedited/);
  assert.throws(()=>verifyHrDecisionMessages([msg,msg],members,roles,OWNER,NOW),
    /trusted unedited/);
  assert.throws(()=>verifyHrDecisionMessages([{...msg,content:text(A,'unexpected','first')}],
    members,roles,OWNER,NOW),/Invalid/);
  assert.throws(()=>verifyHrDecisionMessages([{...msg,timestamp:'2028-01-01T00:00:00Z'}],
    members,roles,OWNER,NOW),/trusted unedited/);
  assert.throws(()=>auditCurrentHrDecisions([A,B],{enabled:false,records:new Map(),
    identities:new Map()},verifyHrDecisionMessages([msg],members,roles,OWNER,NOW),NOW),
    /verified private identity/);
});

test('HR evidence model cannot perform role changes or write to public files',()=>{
  const source=fs.readFileSync(path.join(__dirname,'..','hr-driver-decision-source.js'),'utf8');
  assert.doesNotMatch(source,/fetch\s*\(|writeFileSync\s*\(|appendFileSync\s*\(|method\s*:\s*['"](?:POST|PATCH|DELETE)['"]/);
  assert.doesNotMatch(source,/console\.(?:log|warn|error)\(/);
  assert.match(source,/management-approved-private-discord|activeDriverSourceCoverage/);
});

test('V2 human completion separates confirmed membership start and actual recruiter from author',()=>{
 const content=(id,kind,recruiter,start,ticket)=>HEADER_V2+'\ndiscord_id: '+id+'\ndecision: approved\nadmission: '+kind+'\nticket_id: '+ticket+'\nrecruiter_id: '+recruiter+'\nmembership_start: '+start;
 const recruiter='1777777777777777777';
 const a=content(A,'first',recruiter,'2026-11-16','1777777777777777770');
 const b=content(B,'return','-','2026-11-17','1777777777777777774');
 const records=[message('1777777777777777781',a),message('1777777777777777782',b)];
 const verified=verifyHrDecisionMessages(records,members,roles,OWNER,NOW,new Set([MGT_ROLE]));
 assert.equal(verified.events[0].recruiterId,recruiter);
 assert.equal(verified.events[0].approvedBy,MGR);
 assert.throws(()=>parseHrDecisionRecord(a.replace(recruiter,'-')),/Invalid/);
 assert.throws(()=>parseHrDecisionRecord(a.replace('2026-11-16','2026-02-31')),/Invalid/);
 assert.throws(()=>verifyHrDecisionMessages([message('1777777777777777781',a.replace('2026-11-16','2026-12-01'))],members,roles,OWNER,NOW,new Set([MGT_ROLE])),/trusted unedited/);
 const register={enabled:true,records:new Map([[A,new Date('2026-11-16')],[B,new Date('2026-01-01')]])};
 const stats=verifiedRecruitingPeriod(verified,register,new Date('2026-12-22T00:00:00Z'));
 assert.equal(stats.firstAdmissions,1);assert.equal(stats.returns,1);assert.equal(stats.byRecruiter.get(recruiter),1);
 const duplicated=verifyHrDecisionMessages([...records,message('1777777777777777783',a.replace('1777777777777777770','1777777777777777775'))],members,roles,OWNER,NOW);
 const conflict=verifiedRecruitingPeriod(duplicated,register,new Date('2026-12-22T00:00:00Z'));
 assert.equal(conflict.firstAdmissions,0);assert.equal(conflict.conflictingFirstIdentities,1);
});


test('current UTC recruiting period never counts returns as recruiter admissions or future dates',()=>{
  const recruiter='1777777777777777777';
  const base={decision:'approved',admission:'first',recruiterId:recruiter,discordId:A,ticketId:'1777777777777777770'};
  const evidence={events:[
    {...base,membershipStart:'2026-12-01'},
    {...base,discordId:B,ticketId:'1777777777777777771',admission:'return',membershipStart:'2026-12-02'},
    {...base,discordId:'1777777777777777772',ticketId:'1777777777777777773',membershipStart:'2026-12-28'}
  ]};
  const now=new Date('2026-12-22T00:00:00Z');
  const register={enabled:true,records:new Map([[A,new Date('2026-12-01')],[B,new Date('2026-01-01')]])};
  const stats=verifiedRecruitingPeriod(evidence,register,now,'current');
  assert.equal(stats.period,'2026-12');assert.equal(stats.firstAdmissions,1);
  assert.equal(stats.returns,1);assert.equal(stats.byRecruiter.get(recruiter),1);
  assert.equal(verifiedRecruitingPeriod(evidence,register,now).firstAdmissions,0);
  assert.throws(()=>verifiedRecruitingPeriod(evidence,register,now,'annual'),/Invalid HR recruiting period/);
});

test('recruiter credit requires matching original membership, not merely HR approval or current role',()=>{
  const now=new Date('2026-12-22T00:00:00Z'),recruiter='1777777777777777777';
  const base={decision:'approved',admission:'first',recruiterId:recruiter,discordId:A,ticketId:'1777777777777777770',membershipStart:'2026-12-01'};
  const evidence={events:[base]};
  const empty={enabled:true,records:new Map()};
  assert.throws(()=>verifiedRecruitingPeriod(evidence,null,now,'current'),/original register evidence/);
  const missing=verifiedRecruitingPeriod(evidence,empty,now,'current');
  assert.equal(missing.firstAdmissions,0);assert.equal(missing.unverifiedFirstMembership,1);
  const mismatch=verifiedRecruitingPeriod(evidence,{enabled:true,records:new Map([[A,new Date('2026-11-01')]])},now,'current');
  assert.equal(mismatch.firstAdmissions,0);assert.equal(mismatch.unverifiedFirstMembership,1);
  const valid=verifiedRecruitingPeriod(evidence,{enabled:true,records:new Map([[A,new Date('2026-12-01')]])},now,'current');
  assert.equal(valid.firstAdmissions,1);assert.equal(valid.byRecruiter.get(recruiter),1);
});

test('ambiguous reused tickets quarantine all affected identities; corrected same ticket can remove credit',()=>{
  const now=new Date('2026-12-22T00:00:00Z'),recruiter='1777777777777777777';
  const register={enabled:true,records:new Map([[A,new Date('2026-12-01')],[B,new Date('2026-12-01')]])};
  const base={decision:'approved',admission:'first',recruiterId:recruiter,discordId:A,ticketId:'1777777777777777770',membershipStart:'2026-12-01'};
  const events=[base,{...base,discordId:B},{...base,ticketId:'1777777777777777771'}];
  const conflict=verifiedRecruitingPeriod({events},register,now,'current');
  assert.equal(conflict.firstAdmissions,0);assert.equal(conflict.conflictingTickets,1);
  const revoked=verifiedRecruitingPeriod({events:[base,{...base,decision:'revoked',membershipStart:null}]},register,now,'current');
  assert.equal(revoked.firstAdmissions,0);
});

test('returns require an earlier original date and duplicate return tickets do not inflate totals',()=>{
  const now=new Date('2026-12-22T00:00:00Z');
  const base={decision:'approved',admission:'return',recruiterId:null,discordId:A,ticketId:'1777777777777777770',membershipStart:'2026-12-01'};
  const date=d=>({enabled:true,records:new Map([[A,new Date(d)]])});
  const bad=verifiedRecruitingPeriod({events:[base]},date('2026-12-01'),now,'current');
  assert.equal(bad.returns,0);assert.equal(bad.unverifiedReturnMembership,1);
  const duplicate=verifiedRecruitingPeriod({events:[base,{...base,ticketId:'1777777777777777771'}]},date('2026-01-01'),now,'current');
  assert.equal(duplicate.returns,0);assert.equal(duplicate.conflictingReturns,1);
  const good=verifiedRecruitingPeriod({events:[base]},date('2026-01-01'),now,'current');
  assert.equal(good.returns,1);assert.equal(good.firstAdmissions,0);
});

test('closed recruiting week is Monday–Sunday UTC, crosses year boundaries and never counts current-week or revoked admissions',()=>{
  const {lastCompletedUtcRecruitingWeek}=require('../hr-driver-decision-source');
  const now=new Date('2027-01-04T00:00:00Z');
  assert.deepEqual(lastCompletedUtcRecruitingWeek(now),{from:'2026-12-28',to:'2027-01-04',lastDay:'2027-01-03'});
  assert.deepEqual(lastCompletedUtcRecruitingWeek(new Date('2027-01-03T23:59:59Z')),
    {from:'2026-12-21',to:'2026-12-28',lastDay:'2026-12-27'});
  const recruiter='1777777777777777777';
  const event=(id,ticket,start,overrides={})=>({discordId:id,ticketId:ticket,membershipStart:start,
    decision:'approved',admission:'first',recruiterId:recruiter,...overrides});
  const C='123456789012345680',D='123456789012345681',E='123456789012345682',F='123456789012345683';
  const first=event(A,'1777777777777777770','2026-12-28');
  const returned=event(B,'1777777777777777771','2027-01-03',{admission:'return',recruiterId:null});
  const next=event(C,'1777777777777777772','2027-01-04');
  const former=event(D,'1777777777777777773','2026-12-27');
  const revoked=event(E,'1777777777777777774','2027-01-02');
  const unverified=event(F,'1777777777777777775','2027-01-01');
  const evidence={events:[first,returned,next,former,revoked,unverified,
    {...revoked,decision:'revoked',membershipStart:null}]};
  const register={enabled:true,records:new Map([[A,new Date('2026-12-28')],[B,new Date('2025-01-01')],
    [C,new Date('2027-01-04')],[D,new Date('2026-12-27')],[E,new Date('2027-01-02')]])};
  const result=verifiedRecruitingPeriod(evidence,register,now,'closed-week');
  assert.equal(result.period,'2026-12-28');
  assert.equal(result.firstAdmissions,1);
  assert.equal(result.returns,1);
  assert.equal(result.unverifiedFirstMembership,1);
  assert.equal(result.byRecruiter.get(recruiter),1);
  assert.equal(verifiedRecruitingPeriod(evidence,register,now,'current').period,'2027-01');
  assert.equal(verifiedRecruitingPeriod(evidence,register,now,'closed').period,'2026-12');
});
