'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {auditHrDecisions}=require('../hr-driver-decision-audit');

const GUILD='1114967437788577792';
const REGISTER='1572736232969084948';
const DECISIONS='1383508442857340969';
const OWNER='999000000000000001',MGR='999000000000000002',BOT='999000000000000003';
const DRIVER_ROLE='1204836048845410405',MGT_ROLE='170000000000000002';
const BOT_ROLE='170000000000000005',CEO_ROLE='170000000000000006',HEAD_ROLE='170000000000000007';
const A='123456789012345678',B='123456789012345679';
const roles=[
  {id:GUILD,name:'everyone',permissions:'0'},
  {id:MGT_ROLE,name:'HR Manager',permissions:'0'},
  {id:CEO_ROLE,name:'Founder & CEO',permissions:'0'},
  {id:HEAD_ROLE,name:'Head of HR',permissions:'0'},
  {id:DRIVER_ROLE,name:'Kings Driver',permissions:'0'},
  {id:BOT_ROLE,name:'Kings Systems Bot',permissions:'0',managed:true,tags:{bot_id:BOT}}
];
const members=[
  {user:{id:OWNER,bot:false},roles:[CEO_ROLE]},
  {user:{id:MGR,bot:false},roles:[MGT_ROLE]},
  {user:{id:BOT,bot:true},roles:[BOT_ROLE]},
  {user:{id:A,bot:false},roles:[DRIVER_ROLE]},
  {user:{id:B,bot:false},roles:[DRIVER_ROLE]}
];
const channel=(id)=>({id,guild_id:GUILD,type:0,name:id===DECISIONS?'hr-leadership':'driver-loyalty-records',permission_overwrites:[
  {id:GUILD,type:0,deny:'1024',allow:'0'},
  {id:MGT_ROLE,type:0,deny:'0',allow:'66560'},
  ...(id===DECISIONS?[{id:CEO_ROLE,type:0,deny:'0',allow:'66560'},{id:HEAD_ROLE,type:0,deny:'0',allow:'66560'}]:[]),
  {id:BOT_ROLE,type:0,deny:'0',allow:'66560'}
]});
const registerMessages=[{
  id:'1777777777777777766',author:{id:OWNER,bot:false},
  content:'discord_id: '+A+'\nkings_join_date: 2.2.2021'
    +'\n\ndiscord_id: '+B+'\nkings_join_date: 14.11.2026'
}];
function decisionMessage(id,person,admission) {
  return {
    id,author:{id:MGR,bot:false},timestamp:'2026-11-21T16:00:00Z',
    content:'KINGS_HR_DRIVER_DECISION_V1\ndiscord_id: '+person+
      '\ndecision: approved\nadmission: '+admission+
      '\nticket_id: 1777777777777777771',
    edited_timestamp:null,webhook_id:null
  };
}
function mockServer({decisions=[
  decisionMessage('1777777777777777781',A,'first'),
  decisionMessage('1777777777777777782',B,'return')
],hrChannel=channel(DECISIONS)}={}) {
  const calls=[];
  const transport=async (url,opts)=>{
    calls.push({url,method:opts.method,headers:opts.headers});
    assert.equal(opts.method,'GET');
    const request=new URL(url),p=request.pathname.replace(/^\/api\/v10/,'');
    let value;
    if(p==='/guilds/'+GUILD+'/roles')value=roles;
    else if(p==='/guilds/'+GUILD+'/members')value=members;
    else if(p==='/channels/'+DECISIONS)value=hrChannel;
    else if(p==='/guilds/'+GUILD)value={id:GUILD,owner_id:OWNER};
    else if(p==='/users/@me')value={id:BOT,bot:true};
    else if(p==='/guilds/'+GUILD+'/channels')value=[channel(REGISTER),hrChannel];
    else if(p==='/channels/'+REGISTER+'/messages')value=registerMessages;
    else if(p==='/channels/'+DECISIONS+'/messages')value=[...decisions].sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:1);
    else throw Error('Unexpected mocked GET request path');
    return new Response(JSON.stringify(value),{status:200,
      headers:{'Content-Type':'application/json'}});
  };
  return {calls,transport};
}

test('unconfigured HR decision source does not read network or silently approve old Drivers',async()=>{
  let calls=0;
  const result=await auditHrDecisions({token:'fake',channelId:'',
    transport:async()=>{calls++;throw Error('No network allowed');}});
  assert.deepEqual(result,{status:'not-configured'});
  assert.equal(calls,0);
});

test('authorized HR decisions verify first admission and return approvals for current registered Drivers',async()=>{
  const mock=mockServer();
  const result=await auditHrDecisions({token:'fake-read-only',channelId:DECISIONS,
    transport:mock.transport});
  const {recruitment,...rest}=result;
  assert.equal(recruitment.authority,'confirmed-records-only');
  assert.equal(recruitment.firstAdmissions,0);
  assert.deepEqual(rest,{
    status:'complete-evidence',activeDrivers:2,originalIdentityRegistered:2,
    approvedFirst:1,approvedReturn:1,conflictingDecisions:0,
    approvedWithoutIdentity:0,noFormalDecisionEvidence:0,
    verifiedDecisionEvents:2,authority:'hr-human-approved-private-discord',
    privateCaseReviewCount:0,privateCaseViewPages:2,
    legacyNoFormalEvidence:0
  });
  assert.ok(mock.calls.length>=7);
  assert.ok(mock.calls.every(c=>c.method==='GET'));
  const sanitized=JSON.stringify(result);
  for(const secret of [A,B,MGR,'1777777777777777771','2021-02-02']) {
    assert.equal(sanitized.includes(secret),false);
  }
});

test('historical current Drivers without a stored HR decision remain NOT VERIFIED, not denied',async()=>{
  const mock=mockServer({decisions:[]});
  const result=await auditHrDecisions({token:'fake',channelId:DECISIONS,
    transport:mock.transport});
  assert.equal(result.status,'partial-evidence');
  assert.equal(result.noFormalDecisionEvidence,2);
  assert.equal(result.approvedFirst,0);
  assert.equal(result.privateCaseReviewCount,0);
  assert.equal(result.privateCaseViewPages,1);
  assert.equal(result.legacyNoFormalEvidence,2);
  assert.equal(result.conflictingDecisions,0);
});

test('an insecure HR evidence channel is rejected before reading any decision text',async()=>{
  const mock=mockServer({hrChannel:{...channel(DECISIONS),permission_overwrites:[
    {id:GUILD,type:0,deny:'0',allow:'1024'}
  ]}});
  await assert.rejects(auditHrDecisions({
    token:'fake',channelId:DECISIONS,transport:mock.transport
  }),/deny View Channel/);
  assert.equal(mock.calls.some(x=>new URL(x.url).pathname==='/channels/'+DECISIONS+'/messages'),false);
});

test('untrusted HR human author fails before an approval is counted',async()=>{
  const untrusted={...decisionMessage('1777777777777777781',A,'return'),
    author:{id:A,bot:false}};
  const mock=mockServer({decisions:[untrusted]});
  await assert.rejects(auditHrDecisions({
    token:'fake',channelId:DECISIONS,transport:mock.transport
  }),/trusted unedited human authorization/);
  assert.ok(mock.calls.every(c=>c.method==='GET'));
});

test('workflow checks decision source in existing daily audit but never writes HR decisions',()=>{
  const root=path.resolve(__dirname,'..');
  const workflow=fs.readFileSync(path.join(root,'.github','workflows','driver-register-onboarding.yml'),'utf8');
  const script=fs.readFileSync(path.join(root,'hr-driver-decision-audit.js'),'utf8');
  assert.match(workflow,/node hr-driver-decision-audit\.js/);
  assert.match(workflow,/secrets\.KINGS_HR_DECISIONS_CHANNEL_ID/);
  assert.match(workflow,/node --check hr-driver-decision-source\.js/);
  assert.doesNotMatch(script,/method:\s*['"](?:POST|PATCH|DELETE)['"]/);
  assert.doesNotMatch(script,/writeFileSync\(|appendFileSync\(/);
  assert.doesNotMatch(script,/console\.log\([^\n]*(?:discordId|ticketId|message\.content|approvedBy)/);
});


test('only authorized private callback receives HR identifiers; public audit output stays aggregate-only',async()=>{
  const mock=mockServer();
  let confidentialPages=null;
  const result=await auditHrDecisions({
    token:'fake-private',channelId:DECISIONS,transport:mock.transport,
    privateCaseSink:async pages=>{confidentialPages=pages;}
  });
  assert.equal(result.privateCaseViewPages,2);
  assert.equal(result.privateCaseReviewCount,0);
  assert.ok(confidentialPages);
  const detail=confidentialPages.map(p=>p.content).join('\\n');
  assert.ok(detail.includes(A));
  assert.ok(detail.includes(B));
  assert.ok(detail.includes('HR ticket ID: 1777777777777777771'));
  const safe=JSON.stringify(result);
  for(const privateToken of [A,B,MGR,'1777777777777777771','2021-02-02']){
    assert.ok(!safe.includes(privateToken),'Public aggregate must never include HR case details');
  }
  assert.ok(mock.calls.every(c=>c.method==='GET'));
});

test('without protected source configuration no private HR report is produced or sent',async()=>{
  let calls=0,sinkCalls=0;
  const r=await auditHrDecisions({
    token:'fake',channelId:'',transport:async()=>{calls++;throw Error('No fetch');},
    privateCaseSink:async()=>{sinkCalls++;}
  });
  assert.equal(r.status,'not-configured');
  assert.equal(calls,0);
  assert.equal(sinkCalls,0);
});

test('insecure decision source is rejected before confidential private pages reach a sink',async()=>{
  const mock=mockServer({hrChannel:{...channel(DECISIONS),permission_overwrites:[
    {id:GUILD,type:0,deny:'0',allow:'1024'}
  ]}});
  let sinkCalls=0;
  await assert.rejects(auditHrDecisions({
    token:'fake',channelId:DECISIONS,transport:mock.transport,
    privateCaseSink:async()=>{sinkCalls++;}
  }),/deny View Channel/);
  assert.equal(sinkCalls,0);
});

test('unapproved channel configuration fails before any GET',async()=>{
 let calls=0;
 await assert.rejects(auditHrDecisions({token:'fake',channelId:'1777777777777777778',transport:async()=>{calls++;}}),/configuration is invalid/);
 assert.equal(calls,0);
});

test('approved HR source permits only the verified Galaxy administrator, never other administrator accounts or ambiguous signers',()=>{
 const {verifyHrLeadershipDecisionAccess,GALAXY_BOT}=require('../kings-staff-access-review');
 const adminRole='1800000000000000001';
 const extraRole={id:adminRole,name:'Technical Administrator',permissions:'8'};
 const galaxy={user:{id:GALAXY_BOT,bot:true},roles:[adminRole]};
 const input={guild:{id:GUILD,owner_id:OWNER},guildId:GUILD,roles:[...roles,extraRole],
   members:[...members,galaxy],channels:[channel(DECISIONS)],botId:BOT};
 assert.deepEqual([...verifyHrLeadershipDecisionAccess(input)].sort(),[CEO_ROLE,HEAD_ROLE,MGT_ROLE].sort());
 assert.throws(()=>verifyHrLeadershipDecisionAccess({...input,members:[...input.members,
   {user:{id:'1800000000000000002',bot:true},roles:[adminRole]}]}),/access policy unverified/);
 assert.throws(()=>verifyHrLeadershipDecisionAccess({...input,members:[...input.members,
   {user:{id:'1800000000000000002',bot:false},roles:[adminRole]}]}),/access policy unverified/);
 assert.throws(()=>verifyHrLeadershipDecisionAccess({...input,roles:[...input.roles,
   {id:'1800000000000000003',name:'HR Manager',permissions:'0'}]}),/ambiguous/);
});


test('recruiter map stays exclusively in verified private callback and no callback on blocked access',async()=>{
  const mock=mockServer({decisions:[]});
  let projection;
  const result=await auditHrDecisions({token:'fake',channelId:DECISIONS,transport:mock.transport,
    privateRecruitingSink:async data=>{projection=data;}});
  assert.equal(projection.sourceChannelId,DECISIONS);
  assert.equal(projection.botId,BOT);
  assert.equal(projection.current.firstAdmissions,0);
  assert.ok(projection.current.byRecruiter instanceof Map);
  assert.ok(projection.closed.byRecruiter instanceof Map);
  assert.ok(projection.week.byRecruiter instanceof Map);
  assert.equal(projection.week.firstAdmissions,0);
  assert.equal(projection.week.authority,'confirmed-records-only');
  const {lastCompletedUtcRecruitingWeek}=require('../hr-driver-decision-source');
  assert.equal(projection.week.period,lastCompletedUtcRecruitingWeek(new Date(projection.checkedAt)).from);
  assert.doesNotMatch(JSON.stringify(result),/byRecruiter|sourceChannelId|botId|\"week\"/);
  let sinks=0;
  const blocked=mockServer({hrChannel:{...channel(DECISIONS),permission_overwrites:[]}});
  await assert.rejects(auditHrDecisions({token:'fake',channelId:DECISIONS,transport:blocked.transport,
    privateRecruitingSink:async()=>{sinks++;}}));
  await auditHrDecisions({token:'fake',channelId:'',transport:mock.transport,
    privateRecruitingSink:async()=>{sinks++;}});
  assert.equal(sinks,0);
});
