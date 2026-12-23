'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {advanceCheckpoint}=require('../driver-membership-checkpoint');
const {encrypt,decrypt,findCheckpoint,download,MARKER,FILE}=require('../driver-membership-checkpoint-sync');
const {GUILD_ID:G,REGISTER_CHANNEL_ID:C}=require('../driver-register-completeness');
const DR='1204836048845410405',A='123456789012345678',BOT='999000000000000003';
const now=new Date('2026-12-23T01:00:00Z'),original=new Date('2021-02-02T00:00:00Z');
const member={user:{id:A},roles:[DR],joined_at:'2020-01-01T00:00:00Z'};
const snow=iso=>String((BigInt(Date.parse(iso)-1420070400000)<<22n)+1n);
const event=(iso,active)=>({id:snow(iso),target_id:A,action_type:25,changes:[{key:active?'$add':'$remove',new_value:[{id:DR}]}]});
const granted=event('2026-12-22T01:00:00Z',true);
const args={records:new Map([[A,original]]),members:[member],audit:{complete:true,entries:[granted]},roleId:DR,now};
const advance=(prior,opts={})=>advanceCheckpoint({...args,prior,now:new Date('2026-12-24T01:00:00Z'),...opts});
test('original date is unchanged, absence and subsequent presence are observations not exit or return dates',()=>{
  const base=advanceCheckpoint(args);
  assert.equal(base.rows[0].original,original.toISOString());
  const absent=advance(base,{members:[]});
  assert.deepEqual(absent.rows[0].observations.map(o=>o.status),['active','absent']);
  const returned=advance(absent,{now:new Date('2026-12-25T01:00:00Z'),members:[{...member,joined_at:'2026-12-25T00:00:00Z'}]});
  assert.deepEqual(returned.rows[0].observations.map(o=>o.status),['active','absent','active']);
  assert.equal(returned.rows[0].events.length,1);
  assert.equal(returned.rows[0].original,base.rows[0].original);
  assert.equal(advance(returned,{now:new Date('2026-12-26T01:00:00Z'),members:[{...member,joined_at:'2026-12-25T00:00:00Z'}]}).rows[0].observations.length,3);
});
test('complete overlapping windows retain exact role events past retention and reject missing evidence or conflicting dates',()=>{
  const base=advanceCheckpoint(args);
  assert.throws(()=>advance(base,{audit:{complete:true,entries:[]}}),/lost or conflicting/);
  assert.throws(()=>advance(base,{audit:{complete:false,entries:[]}}),/incomplete/);
  assert.throws(()=>advance(base,{records:new Map([[A,new Date('2022-01-01')]])}),/conflicts/);
  const old=advance(base,{now:new Date('2027-01-31T01:00:00Z')});
  const retained=advance(old,{now:new Date('2027-03-01T01:00:00Z'),audit:{complete:true,entries:[]}});
  assert.equal(retained.rows[0].events[0].id,granted.id);
  assert.throws(()=>advance(base,{now:new Date('2027-03-01T01:00:00Z'),audit:{complete:true,entries:[]}}),/overlap/);
  const removed=event('2026-12-23T15:00:00Z',false);
  assert.equal(advance(base,{members:[{...member,roles:[]}],audit:{complete:true,entries:[removed,granted]}}).rows[0].events.at(-1).active,false);
});
test('authenticated encrypted state round-trip; wrong key or tampering does not decode',()=>{
  const state=advanceCheckpoint(args),key='a'.repeat(40),bytes=encrypt(state,key);
  assert.equal(bytes.includes(Buffer.from(A)),false);
  assert.deepEqual(decrypt(bytes,key),state);
  assert.throws(()=>decrypt(bytes,'b'.repeat(40)));
  const corrupt=Buffer.from(bytes);corrupt[15]^=1;assert.throws(()=>decrypt(corrupt,key));
});
test('single fixed bot-owned message, exact attachment scope and size; duplicate/unowned denied',async()=>{
  const bytes=encrypt(advanceCheckpoint(args),'a'.repeat(40)),aid='999000000000000005';
  const msg={id:'999000000000000006',author:{id:BOT,bot:true},channel_id:C,type:0,content:MARKER,embeds:[],
    attachments:[{id:aid,filename:FILE,size:bytes.length,url:'https://cdn.discordapp.com/attachments/'+C+'/'+aid+'/'+FILE+'?ex=1'}]};
  assert.equal((await findCheckpoint(async()=>[msg],BOT)).message.id,msg.id);
  await assert.rejects(findCheckpoint(async()=>[msg,{...msg,id:'999000000000000004'}],BOT),/uniqueness/);
  await assert.rejects(findCheckpoint(async()=>[{...msg,author:{id:A}}],BOT),/ownership/);
  assert.deepEqual(await download(msg,async(url,opt)=>{assert.equal(opt.headers,undefined);return new Response(bytes);}),bytes);
  await assert.rejects(download({...msg,attachments:[{...msg.attachments[0],url:'https://evil.example/attachments/'+C+'/'+aid+'/'+FILE}]},async()=>assert.fail()),/URL invalid/);
  await assert.rejects(download(msg,async()=>new Response(Buffer.concat([bytes,Buffer.from('x')]))),/size/);
});
test('preview, explicit bootstrap, same-message update, missing-state refusal and private exact readback',async()=>{
  const {runMembershipCheckpoint}=require('../driver-membership-checkpoint-sync');
  const O='999000000000000001',BR='170000000000000005',aid='999000000000000005',mid='999000000000000006';
  const bot={id:BOT,bot:true},roles=[
    {id:G,name:'@everyone',permissions:'0'},
    {id:DR,name:'Kings Driver',permissions:'0'},
    {id:BR,name:'Kings Systems Bot',permissions:String((1n<<10n)|(1n<<11n)|(1n<<14n)|(1n<<15n)|(1n<<16n)),managed:true,tags:{bot_id:BOT}}
  ];
  const members=[{user:{id:O},roles:[]},{user:bot,roles:[BR]},member];
  const channel={id:C,guild_id:G,type:0,permission_overwrites:[{id:G,type:0,allow:'0',deny:'1024'}, {id:BR,type:0,allow:'66560',deny:'0'}]};
  const originalMessage={id:'999000000000000004',author:{id:O},content:'discord_id: '+A+'\nkings_join_date: 2.2.2021'};
  let messages=[originalMessage],bytes,seq=0;const writes=[];
  const transport=async(url,opt)=>{
    const u=new URL(url),p=u.pathname.replace('/api/v10',''),method=opt.method;
    let value;
    if(u.hostname==='cdn.discordapp.com'){assert.equal(opt.headers,undefined);return new Response(bytes);}
    if(method==='POST'||method==='PATCH'){
      assert.equal(p,'/channels/'+C+'/messages'+(method==='PATCH'?'/'+mid:''));
      assert.equal(JSON.parse(opt.body.get('payload_json')).content,MARKER);
      bytes=Buffer.from(await opt.body.get('files[0]').arrayBuffer());
      const a=String(BigInt(aid)+BigInt(seq++));
      value={id:mid,author:bot,channel_id:C,type:0,content:MARKER,embeds:[],
        attachments:[{id:a,filename:FILE,size:bytes.length,url:'https://cdn.discordapp.com/attachments/'+C+'/'+a+'/'+FILE}]};
      messages=[originalMessage,value];writes.push(method);
    }else{
      assert.equal(method,'GET');
      if(p==='/users/@me')value=bot;
      else if(p==='/guilds/'+G+'/roles')value=roles;
      else if(p==='/guilds/'+G+'/members')value=members;
      else if(p==='/guilds/'+G)value={id:G,owner_id:O};
      else if(p==='/guilds/'+G+'/channels')value=[channel];
      else if(p==='/guilds/'+G+'/audit-logs')value={audit_log_entries:[granted]};
      else if(p==='/channels/'+C)value=channel;
      else if(p==='/channels/'+C+'/messages')value=[...messages].reverse();
      else if(p==='/channels/'+C+'/messages/'+mid)value=messages.at(-1);
      else assert.fail(p);
    }
    return new Response(JSON.stringify(value));
  };
  const options={token:'test-only',secret:'a'.repeat(40),transport,clock:()=>now};
  assert.equal((await runMembershipCheckpoint(options)).status,'not-initialized');
  await assert.rejects(runMembershipCheckpoint({...options,mode:'update',authorization:'confirmed'}),/automatic initialization refused/);
  await assert.rejects(runMembershipCheckpoint({...options,mode:'initialize'}),/not authorized/);
  assert.deepEqual(writes,[]);
  assert.equal((await runMembershipCheckpoint({...options,mode:'initialize',authorization:'confirmed'})).writes,1);
  await assert.rejects(runMembershipCheckpoint({...options,mode:'initialize',authorization:'confirmed'}),/already exists/);
  const updated=await runMembershipCheckpoint({...options,mode:'update',authorization:'confirmed',clock:()=>new Date('2026-12-24T01:00:00Z')});
  assert.equal(updated.status,'verified');assert.deepEqual(writes,['POST','PATCH']);
  assert.equal(messages.length,2);assert.equal(messages[0],originalMessage);
  assert.equal(decrypt(bytes,options.secret).rows[0].original,original.toISOString());
  assert.doesNotMatch(JSON.stringify(updated),new RegExp(A));
});
test('live diagnostic emits only fixed stage and known safe reason, never raw personal data',()=>{
  const {safeFailure}=require('../driver-membership-checkpoint-sync');
  assert.deepEqual(safeFailure('private-permissions',Error('Private membership attachment permission unavailable.')),
    {stage:'private-permissions',reason:'attach-files-required'});
  assert.deepEqual(safeFailure(A,Error('private user '+A)),{stage:'unknown',reason:'source-or-verification-failed'});
});
test('known bot role activity is excluded without weakening original-record conflict checks',()=>{
  const botMember={user:{id:BOT,bot:true},roles:[DR],joined_at:member.joined_at};
  const bEvent={...granted,id:snow('2026-12-22T02:00:00Z'),target_id:BOT};
  const state=advanceCheckpoint({...args,members:[member,botMember],audit:{complete:true,entries:[granted,bEvent]}});
  assert.equal(state.rows.length,1);assert.equal(state.rows[0].id,A);
  assert.throws(()=>advanceCheckpoint({...args,members:[member,botMember],records:new Map([[BOT,original]]),
    audit:{complete:true,entries:[granted,bEvent]}}),e=>e.checkpointReason==='registered-bot-conflict');
});
