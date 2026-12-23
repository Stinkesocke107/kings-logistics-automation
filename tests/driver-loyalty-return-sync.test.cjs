'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {GUILD_ID:G,REGISTER_CHANNEL_ID:C}=require('../driver-register-completeness');
const {formatReturnRecord,parseReturnRecord,isOwnedReturnMessage,planReturnStarts}=require('../driver-loyalty-return-evidence');
const {runReturnReconciliation,returnRequest}=require('../driver-loyalty-return-sync');
const {returnDecisionProjection}=require('../hr-driver-decision-source');
const {loadRegister}=require('../driver-loyalty-register');
const {sandbox}=require('./sandbox.cjs');
const {advanceCheckpoint}=require('../driver-membership-checkpoint');
const {encrypt,MARKER,FILE}=require('../driver-membership-checkpoint-sync');
const secret='test-only-private-checkpoint-key-1234567890';
const HR='1383508442857340969',DR='1204836048845410405';
const OWNER='999000000000000001',MGR='999000000000000002',BOT='999000000000000003';
const A='123456789012345678',B='123456789012345679';
const M='170000000000000002',BR='170000000000000005',CEO='170000000000000006',HEAD='170000000000000007';
const now=new Date('2026-12-23T01:00:00Z'),original=new Date('2021-02-02T00:00:00Z');
const snow=(iso,suffix=1n)=>String((BigInt(Date.parse(iso)-1420070400000)<<22n)+suffix);
const grant=snow('2026-12-22T12:00:00Z'),remove=snow('2026-12-22T11:00:00Z');
const recordId=snow('2026-12-23T00:59:00Z');
const decisionId=snow('2026-12-22T12:10:00Z');
const event=(id,active,userId=A)=>({id,target_id:userId,action_type:25,
  changes:[{key:active?'$add':'$remove',new_value:[{id:DR}]}]});
const bot={id:BOT,bot:true};
const member={user:{id:A,bot:false},roles:[DR],joined_at:'2020-01-01T00:00:00Z'};
const approved={hasReturn:true,conflict:false,admission:'return',decision:'approved',membershipStart:'2026-12-22',recordedAt:'2026-12-22T12:10:00Z'};
const row={userId:A,date:'2026-12-22',grantId:grant};
function pure({saved=false,decision=approved,events=[event(remove,false),event(grant,true)],at=now,who=member,membershipHistory=null}={}){
  return planReturnStarts({members:[who],roleId:DR,register:{enabled:true,records:new Map([[A,original]]),
    loyaltyReturns:new Map(saved?[[A,row]]:[])},decisions:new Map(decision?[[A,decision]]:[]),
    audit:{complete:true,entries:events},now:at,membershipHistory});
}

test('return record is separate, canonical, bot-owned, unedited and contains no HR details',()=>{
  const text=formatReturnRecord(A,grant,now);
  assert.deepEqual(parseReturnRecord(text,now),row);
  assert.doesNotMatch(text,/ticket|recruiter|approvedBy|kings_join_date/);
  const stored={id:recordId,author:bot,channel_id:C,type:0,edited_timestamp:null,embeds:[],attachments:[],content:text};
  const scope={botId:BOT,guildId:G,channelId:C};
  assert.equal(isOwnedReturnMessage(stored,scope,now),true);
  for(const bad of [{...stored,author:{id:MGR,bot:false}},{...stored,edited_timestamp:now.toISOString()},
    {...stored,channel_id:HR},{...stored,webhook_id:BOT},{...stored,content:text+'\nextra: bad'}])
    assert.equal(isOwnedReturnMessage(bad,scope,now),false);
  assert.throws(()=>parseReturnRecord(text.replace('2026-12-22','2026-12-21'),now),/Invalid private Loyalty return/);
});

test('confirmed return needs matching grant and durable readback before replacing tenure clock',()=>{
  const p=pure();
  assert.deepEqual(p.create,[row]);assert.equal(p.ready.size,0);assert.ok(p.pending.has(A));
  const finished=pure({saved:true});
  assert.equal(finished.ready.get(A).toISOString(),'2026-12-22T00:00:00.000Z');
  assert.equal(finished.pending.size,0);assert.equal(finished.create.length,0);
  assert.equal(original.toISOString(),'2021-02-02T00:00:00.000Z');
});

test('unverified, revoked, ambiguous, stale or newer unmatched grants preserve existing roles',()=>{
  for(const p of [
    pure({decision:null}),pure({decision:{...approved,conflict:true}}),
    pure({decision:{...approved,decision:'revoked'},saved:true}),
    pure({decision:{...approved,membershipStart:'2026-12-21'}}),
    pure({decision:{...approved,recordedAt:'2026-12-22T11:55:00Z'}}),
    pure({events:[]}),
    pure({events:[event(grant,true),event(snow('2026-12-22T12:01:00Z'),true)]}),
    pure({saved:true,events:[event(grant,true),event(snow('2026-12-22T12:11:00Z'),false),event(snow('2026-12-22T12:12:00Z'),true)]}),
    pure({who:{...member,joined_at:'2026-12-22T12:01:00Z'}})
  ]){
    assert.ok(p.pending.has(A));assert.equal(p.ready.size,0);assert.equal(p.create.length,0);
  }
  const grantOnly=pure({decision:null,events:[event(grant,true)]});
  assert.ok(grantOnly.pending.has(A),'a later unexplained grant is held, never treated as approval');
  assert.equal(grantOnly.create.length,0);assert.equal(grantOnly.ready.size,0);
});

function checkpoint({at=now,events=[event(remove,false),event(grant,true)],who=member,prior=null}={}){
  return advanceCheckpoint({prior,records:new Map([[A,original]]),members:who?[who]:[],
    audit:{complete:true,entries:events},roleId:DR,now:at});
}
test('confirmed date survives audit retention only with continuous authenticated history, not newer membership or revocation',()=>{
  const base=checkpoint(),mid=checkpoint({at:new Date('2027-01-30T01:00:00Z'),prior:base});
  const at=new Date('2027-03-01T01:00:00Z'),membershipHistory=checkpoint({at,events:[],prior:mid});
  const p=pure({saved:true,at,events:[],membershipHistory});
  assert.equal(p.ready.get(A).toISOString(),'2026-12-22T00:00:00.000Z');
  assert.equal(p.membershipHistoryVerified,true);
  assert.ok(pure({saved:true,at,events:[]}).pending.has(A),'absence of recent audit is not continuity');
  assert.ok(pure({saved:true,at,events:[],decision:null,membershipHistory}).pending.has(A));
  const newer={...member,joined_at:'2027-02-01T00:00:00Z'};
  const newHistory=checkpoint({at,events:[],prior:mid,who:newer});
  assert.ok(pure({saved:true,at,events:[],who:newer,membershipHistory:newHistory}).pending.has(A));
  assert.ok(pure({at,events:[],membershipHistory}).pending.has(A));
});
test('observed later interruption or newer role grant holds historical clock without inventing a return date',()=>{
  const base=checkpoint(),absent=checkpoint({at:new Date('2026-12-24T01:00:00Z'),who:null,prior:base});
  const active=checkpoint({at:new Date('2027-01-30T01:00:00Z'),prior:absent});
  const at=new Date('2027-03-01T01:00:00Z'),membershipHistory=checkpoint({at,events:[],prior:active});
  for(const plan of [pure({saved:true,at,events:[],membershipHistory}),
    pure({decision:null,at,events:[],membershipHistory})]){
    assert.ok(plan.pending.has(A));assert.ok(plan.historyHeld.has(A));assert.equal(plan.ready.size,0);assert.equal(plan.create.length,0);
  }
  const freshGrant=event(snow('2026-12-24T12:00:00Z'),true);
  const next=checkpoint({at:new Date('2026-12-25T01:00:00Z'),events:[event(remove,false),event(grant,true),freshGrant],prior:absent});
  assert.ok(pure({saved:true,at:new Date(next.observedAt),events:[event(remove,false),event(grant,true),freshGrant],membershipHistory:next}).pending.has(A));
});
test('uninterrupted original dates do not receive a false return hold; new grants still need current audit and HR',()=>{
  const history=checkpoint({events:[]});
  const p=pure({decision:null,events:[],membershipHistory:history});
  assert.equal(p.pending.size,0);assert.equal(p.ready.size,0);assert.equal(p.create.length,0);
  const candidate=pure({membershipHistory:checkpoint()});assert.deepEqual(candidate.create,[row]);
  assert.throws(()=>pure({membershipHistory:{...checkpoint(),observedAt:'2026-12-01T00:00:00.000Z'}}),/projection required/);
});

test('minimal HR projection excludes recruiter, ticket, signer and detects cross-identity ticket conflicts',()=>{
  const e={discordId:A,admission:'return',decision:'approved',membershipStart:'2026-12-22',
    recordedAt:approved.recordedAt,ticketId:'999999999999999999',recruiterId:B,approvedBy:MGR};
  const other={...e,discordId:B};
  const p=returnDecisionProjection({events:[e,other],latest:new Map([[A,e],[B,other]])});
  assert.ok(p.get(A).conflict);assert.ok(p.get(B).conflict);
  assert.doesNotMatch(JSON.stringify([...p.values()]),/ticket|recruiter|approvedBy|999999999999999999/);
});

function server({denied=false,wrongDate=false,readback=false,history=[],noDecision=false,dropBeforePost=false,missingCheckpoint=false,corruptCheckpoint=false,staleCheckpoint=false}={}){
  const roles=[
    {id:G,name:'@everyone',permissions:'0'},
    {id:M,name:'HR Manager',permissions:'0'},
    {id:CEO,name:'Founder & CEO',permissions:'0'},
    {id:HEAD,name:'Head of HR',permissions:'0'},
    {id:DR,name:'Kings Driver',permissions:'0'},
    {id:BR,name:'Kings Systems Bot',permissions:String((1n<<10n)|(1n<<11n)|(1n<<14n)|(1n<<16n)),managed:true,tags:{bot_id:BOT}}
  ];
  const members=[{user:{id:OWNER,bot:false},roles:[CEO]}, {user:{id:MGR,bot:false},roles:[M]},
    {user:bot,roles:[BR]},member];
  const channel=(id)=>({id,guild_id:G,type:0,name:id===HR?'hr-leadership':'driver-loyalty-records',
    permission_overwrites:[
      {id:G,type:0,deny:'1024',allow:'0'},
      {id:M,type:0,deny:'0',allow:'66560'},
      ...(id===HR?[{id:CEO,type:0,deny:'0',allow:'66560'},{id:HEAD,type:0,deny:'0',allow:'66560'}]:[]),
      {id:BR,type:0,deny:'0',allow:'66560'}
    ]});
  const reg=channel(C),hr=channel(HR);
  if(denied)hr.permission_overwrites=[];
  const old={id:snow('2026-01-01T00:00:00Z'),author:{id:OWNER,bot:false},content:'discord_id: '+A+'\nkings_join_date: 2.2.2021'};
  const checkpointId=snow('2026-12-23T00:00:00Z'),aid='170000000000000008';
  const base=staleCheckpoint?checkpoint({at:new Date('2026-10-01'),events:[]}):checkpoint({at:new Date('2026-12-23T00:00:00Z')});
  const bytes=encrypt(base,secret);if(corruptCheckpoint)bytes[15]^=1;
  const checkpointMessage={id:checkpointId,author:bot,channel_id:C,type:0,embeds:[],content:MARKER,
    attachments:[{id:aid,filename:FILE,size:bytes.length,url:'https://cdn.discordapp.com/attachments/'+C+'/'+aid+'/'+FILE+'?ex=1'}]};
  const messages=[old,...history,...(missingCheckpoint?[]:[checkpointMessage])],calls=[];let rosterReads=0;
  const d={id:decisionId,author:{id:MGR,bot:false},timestamp:approved.recordedAt,edited_timestamp:null,webhook_id:null,
    content:'KINGS_HR_DRIVER_DECISION_V2\ndiscord_id: '+A+'\ndecision: approved\nadmission: return\nticket_id: 1777777777777777771\nrecruiter_id: -\nmembership_start: '+(wrongDate?'2026-12-21':'2026-12-22')};
  const transport=async(url,opt)=>{
    const u=new URL(url),p=u.pathname.replace('/api/v10',''),method=opt.method||'GET';
    calls.push({p,method,body:opt.body});
    let value;
    if(u.hostname==='cdn.discordapp.com'){assert.equal(opt.headers,undefined);return new Response(bytes);}
    if(method==='POST'){
      assert.equal(p,'/channels/'+C+'/messages');
      const body=JSON.parse(opt.body);assert.deepEqual(body.allowed_mentions,{parse:[]});
      assert.equal(body.nonce,grant);assert.equal(body.enforce_nonce,true);
      value={id:recordId,author:bot,channel_id:C,type:0,edited_timestamp:null,embeds:[],attachments:[],content:body.content};
      messages.push(value);
    }else{
      assert.equal(method,'GET');
      if(p==='/users/@me')value=bot;
      else if(p==='/guilds/'+G)value={id:G,owner_id:OWNER};
      else if(p==='/guilds/'+G+'/roles')value=roles;
      else if(p==='/guilds/'+G+'/members'){
        rosterReads++;value=dropBeforePost&&rosterReads>=5?members.map(m=>m.user.id===A?{...m,roles:[]}:m):members;
      }
      else if(p==='/guilds/'+G+'/channels')value=[reg,hr];
      else if(p==='/guilds/'+G+'/audit-logs')value={audit_log_entries:[event(grant,true),event(remove,false)]};
      else if(p==='/channels/'+C)value=reg;
      else if(p==='/channels/'+HR)value=hr;
      else if(p==='/channels/'+HR+'/messages')value=noDecision?[]:[d];
      else if(p==='/channels/'+C+'/messages')value=[...messages].sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:1);
      else if(p==='/channels/'+C+'/messages/'+recordId)value=readback?{...messages.at(-1),content:'changed'}:messages.at(-1);
      else throw Error('Unexpected mocked route');
    }
    return new Response(JSON.stringify(value),{status:200});
  };
  return {transport,calls,messages,roles,members,reg};
}

test('existing onboarding preview is read-only and durable live write is idempotent and exact',async()=>{
  const fake=server(),args={token:'test-only',secret,channelId:HR,transport:fake.transport,clock:()=>now};
  const preview=await runReturnReconciliation(args);
  assert.equal(preview.eligible,1);assert.equal(preview.created,0);assert.equal(preview.membershipHistoryVerified,true);
  assert.ok(fake.calls.every(x=>x.method==='GET'));
  await assert.rejects(runReturnReconciliation({...args,mode:'live'}),/not authorized/);
  const result=await runReturnReconciliation({...args,mode:'live',authorization:'confirmed'});
  assert.equal(result.created,1);
  assert.equal(fake.calls.filter(x=>x.method==='POST').length,1);
  const again=await runReturnReconciliation({...args,mode:'live',authorization:'confirmed'});
  assert.equal(again.verifiedStarts,1);assert.equal(again.created,0);
  assert.equal(fake.calls.filter(x=>x.method==='POST').length,1);
  assert.match(fake.messages[0].content,/kings_join_date: 2.2.2021/);
  assert.doesNotMatch(JSON.stringify(result),new RegExp(A+'|'+grant));
  const get=returnRequest({token:'test-only',transport:fake.transport});
  const reg=await loadRegister(get,G,fake.roles,fake.members,BOT,{channelId:C,includeLoyaltyReturns:true});
  assert.equal(reg.records.get(A).toISOString(),'2021-02-02T00:00:00.000Z');
  assert.equal(reg.loyaltyReturns.get(A).date,'2026-12-22');
  assert.equal((await loadRegister(get,G,fake.roles,fake.members,BOT,{channelId:C})).loyaltyReturns,undefined);
});

test('blocked HR, unmatched proof and bad exact readback fail safely with no role or ticket requests',async()=>{
  const input={token:'test-only',secret,channelId:HR,clock:()=>now,mode:'live',authorization:'confirmed'};
  const denied=server({denied:true});
  await assert.rejects(runReturnReconciliation({...input,transport:denied.transport}));
  assert.ok(denied.calls.every(c=>c.method==='GET'));
  for(const fake of [server({wrongDate:true}),server({noDecision:true})]){
    const summary=await runReturnReconciliation({...input,transport:fake.transport});
    assert.equal(summary.created,0);assert.ok(fake.calls.every(c=>c.method==='GET'));
  }
  for(const fake of [server({missingCheckpoint:true}),server({corruptCheckpoint:true}),server({staleCheckpoint:true})]){
    await assert.rejects(runReturnReconciliation({...input,transport:fake.transport}));
    assert.ok(fake.calls.every(c=>c.method==='GET'));
  }
  const mismatch=server({readback:true});
  await assert.rejects(runReturnReconciliation({...input,transport:mismatch.transport}),/readback/);
  assert.deepEqual(mismatch.calls.filter(c=>c.method!=='GET').map(c=>c.method),['POST']);
});

test('role solver uses confirmed durable date, holds pending and keeps original identity count',()=>{
  const sb=sandbox('driver-loyalty-roles.js',{env:{DRIVER_LOYALTY_ROLE_MODE:'dry-run'}});
  const result=sb.run(`(()=>{
    const id='${A}',driver='${DR}',tier='123456789012345670',umbrella='123456789012345671';
    const members=[{user:{id,bot:false},roles:[driver,umbrella,tier]}];
    const managed={driver:{id:driver},umbrella:{id:umbrella},tiers:[{role:{id:tier},months:1,id:'1m'}],ids:[umbrella,tier]};
    const reg={enabled:true,records:new Map([[id,new Date('2021-02-02')]])};
    const now=new Date('2026-12-23');
    const pending=planDiscordLoyalty(members,managed,now,reg,{returnPlan:{ready:new Map(),pending:new Set([id])}});
    const ready=planDiscordLoyalty(members,managed,now,reg,{returnPlan:{ready:new Map([[id,new Date('2026-12-22')]]),pending:new Set()}});
    return {pending:pending.stats,changes:ready.changes,ready:ready.stats,original:reg.records.get(id).toISOString()};
  })()`);
  assert.equal(result.pending.roleRemovals,0);assert.equal(result.pending.returnStartReview,1);
  assert.equal(result.ready.registeredKingsDates,1);assert.equal(result.ready.verifiedReturnStarts,1);
  assert.equal(result.ready.roleRemovals,2);assert.equal(result.changes[0].returnBased,true);
  assert.equal(result.original,'2021-02-02T00:00:00.000Z');
});
test('existing workflows reuse scheduled register writer and role-read-only preview; HR secret stays scoped',()=>{
  const onboarding=fs.readFileSync(require.resolve('../.github/workflows/driver-register-onboarding.yml'),'utf8');
  const loyalty=fs.readFileSync(require.resolve('../.github/workflows/driver-achievements.yml'),'utf8');
  assert.match(onboarding,/node driver-loyalty-return-sync\.js/);
  assert.match(onboarding,/KINGS_AUTO_REGISTER_MODE:.*schedule.*sync_driver_register/);
  assert.equal((loyalty.match(/KINGS_HR_DECISIONS_CHANNEL_ID:/g)||[]).length,2);
  assert.doesNotMatch(loyalty,/node driver-loyalty-return-sync\.js/);
  assert.equal((loyalty.match(/DRIVER_STATE_KEY:/g)||[]).length,2);
  assert.ok(onboarding.indexOf('Verify encrypted private membership history')<onboarding.indexOf('Reconcile confirmed return dates'));
  assert.match(onboarding,/id: membership_history\s+continue-on-error: true/);
  assert.match(onboarding,/Reconcile confirmed return dates into existing private register\s+if: steps.membership_history.outcome == 'success'/);
  assert.match(onboarding,/always\(\) && steps.membership_history.outcome == 'failure'/);

});

test('register rejects duplicate grants and forged return records rather than overwriting original dates',async()=>{
  const text=formatReturnRecord(A,grant,now);
  const proper={id:recordId,author:bot,channel_id:C,type:0,edited_timestamp:null,embeds:[],attachments:[],content:text};
  for(const history of [[proper,{...proper,id:snow('2026-12-23T00:58:00Z')}],
    [{...proper,author:{id:MGR,bot:false}}]]){
    const fake=server({history});
    await assert.rejects(loadRegister(returnRequest({token:'test-only',transport:fake.transport}),G,
      fake.roles,fake.members,BOT,{channelId:C,includeLoyaltyReturns:true}),/unique grant unverified/);
    assert.ok(fake.calls.every(c=>c.method==='GET'));
  }
});

test('a known HR return can never be misregistered as a new original identity',()=>{
  const {firstGrantAllowedByHr}=require('../driver-discord-auto-register');
  const entry={userId:A,joinedAt:new Date('2026-12-22')};
  assert.equal(firstGrantAllowedByHr(entry,new Map()),true);
  assert.equal(firstGrantAllowedByHr(entry,new Map([[A,approved]])),false);
  assert.equal(firstGrantAllowedByHr(entry,new Map([[A,{...approved,hasReturn:false,admission:'first'}]])),true);
  assert.equal(firstGrantAllowedByHr(entry,new Map([[A,{...approved,hasReturn:false,admission:'first',decision:'revoked'}]])),false);
});

test('late role removal before persistence prevents the only permitted POST',async()=>{
  const fake=server({dropBeforePost:true});
  await assert.rejects(runReturnReconciliation({token:'test-only',secret,channelId:HR,transport:fake.transport,
    clock:()=>now,mode:'live',authorization:'confirmed'}),/Current Driver membership changed/);
  assert.ok(fake.calls.every(c=>c.method==='GET'));
});
