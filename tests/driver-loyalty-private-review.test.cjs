'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {GUILD_ID:G,REGISTER_CHANNEL_ID:C}=require('../driver-register-completeness');
const {TITLE,buildReviewEmbed,verifyReviewDestination,publishPrivateLoyaltyReview}=require('../driver-loyalty-review');
const {parseDriverIdentityRecords}=require('../driver-identity-register');
const OWNER='123456789012345671',BOT='123456789012345672',MEMBER='123456789012345673',
  MANAGER='123456789012345674',HR='123456789012345675',GALAXY='697498867754729482',
  OTHER='123456789012345676',BR='123456789012345681',MR='123456789012345682',
  HRR='123456789012345683',GR='123456789012345684',OR='123456789012345685',
  DR='123456789012345686',U='123456789012345687',T1='123456789012345688',T2='123456789012345689',
  MSG='123456789012345699';
const V=1n<<10n,S=1n<<11n,E=1n<<14n,H=1n<<16n;
const now=new Date('2026-12-22T03:30:00Z');
const managed={driver:{id:DR},umbrella:{id:U},tiers:[
  {role:{id:T1},label:'1 Month with Kings'},{role:{id:T2},label:'3 Months with Kings'}],ids:[U,T1,T2]};
const plan={changes:[{userId:MEMBER,isDriver:true,add:[U,T2],remove:[T1]}],
  stats:{roleAdditions:2,roleRemovals:1,currentDrivers:1,registeredKingsDates:1},reviewRequired:true};
const bot={id:BOT,bot:true};
function fixture(){
  const roles=[
    {id:G,name:'@everyone',permissions:'0'},
    {id:BR,name:'Kings Systems',permissions:String(V|S|E|H),tags:{bot_id:BOT}},
    {id:MR,name:'Kings Management',permissions:'0'},
    {id:HRR,name:'Head of HR',permissions:'0'},
    {id:GR,name:'GalaxyBot',permissions:'8'},
    {id:OR,name:'Other',permissions:'0'},
    {id:DR,name:'Kings Driver',permissions:'0'},
    ...managed.ids.map(id=>({id,name:'Cosmetic',permissions:'0'}))
  ];
  const members=[
    {user:{id:OWNER},roles:[]},
    {user:bot,roles:[BR]},
    {user:{id:MEMBER},roles:[DR,T1]},
    {user:{id:MANAGER},roles:[MR]},
    {user:{id:HR},roles:[HRR]},
    {user:{id:GALAXY,bot:true},roles:[GR]},
    {user:{id:OTHER},roles:[OR]}
  ];
  const channel={id:C,guild_id:G,type:0,permission_overwrites:[
    {id:G,type:0,allow:'0',deny:String(V)},
    {id:BR,type:0,allow:String(V),deny:'0'},
    {id:MR,type:0,allow:String(V|H),deny:'0'},
    {id:HRR,type:0,allow:String(V|H),deny:'0'}]};
  return {roles,members,channel,bot,ownerId:OWNER};
}
function stored(embed,id=MSG,author=bot){return {id,author,channel_id:C,type:0,content:'',embeds:[embed],attachments:[]};}
function server({history=[],mutateReadback=false,modify=null}={}){
  const f=fixture(),calls=[];let saved=null;
  if(modify)modify(f);
  const transport=async(url,opt)=>{
    const p=url.replace('https://discord.com/api/v10',''),method=opt.method;
    calls.push({p,method,body:opt.body});
    let out;
    if(method==='POST'||method==='PATCH'){
      assert.ok(p==='/channels/'+C+'/messages'||p==='/channels/'+C+'/messages/'+MSG);
      const body=JSON.parse(opt.body);assert.deepEqual(body.allowed_mentions,{parse:[]});assert.equal(body.content,'');
      saved=stored(body.embeds[0]);out=saved;
    }else if(p==='/users/@me')out=bot;
    else if(p==='/guilds/'+G)out={owner_id:OWNER};
    else if(p==='/guilds/'+G+'/roles')out=f.roles;
    else if(p.startsWith('/guilds/'+G+'/members?'))out=f.members;
    else if(p==='/channels/'+C)out=f.channel;
    else if(p.startsWith('/channels/'+C+'/messages?'))out=history;
    else if(p==='/channels/'+C+'/messages/'+MSG){
      out=structuredClone(saved||history[0]);
      if(saved&&mutateReadback)out.embeds[0].fields[0].value='changed';
    }else throw Error('Unexpected mocked route');
    return new Response(JSON.stringify(out),{status:200});
  };
  return {transport,calls};
}
test('complete private review renders individual cosmetic changes and never becomes a register record',()=>{
  const embed=buildReviewEmbed(plan,managed,now);
  assert.match(embed.description,/2 additions \/ 1 removals/);
  assert.match(embed.fields[0].value,new RegExp(MEMBER));
  assert.match(embed.fields[0].value,/\+ Driver Loyalty, 3 Months with Kings/);
  assert.match(embed.fields[0].value,/− 1 Month with Kings/);
  assert.deepEqual(parseDriverIdentityRecords(''),[]);
  assert.throws(()=>buildReviewEmbed({...plan,stats:{...plan.stats,roleRemovals:0}},managed,now),/totals/);
  assert.throws(()=>buildReviewEmbed({...plan,changes:[{...plan.changes[0],add:[DR]}]},managed,now),/individual/);
  const changes=Array.from({length:100},(_,i)=>({...plan.changes[0],userId:String(123456789012345600n+BigInt(i))}));
  assert.throws(()=>buildReviewEmbed({...plan,changes,stats:{...plan.stats,roleAdditions:200,roleRemovals:100}},managed,now),/one complete private message/);
});
test('existing register readers and exact Galaxy administrator are allowed, unrelated administrator is blocked',()=>{
  assert.equal(verifyReviewDestination(fixture()),true);
  const f=fixture();f.roles.find(r=>r.id===OR).permissions='8';
  assert.throws(()=>verifyReviewDestination(f),/unapproved effective Administrator/);
  const g=fixture();g.members.find(m=>m.user.id===GALAXY).user.bot=false;
  assert.throws(()=>verifyReviewDestination(g),/unapproved effective Administrator/);
  const h=fixture();h.channel.permission_overwrites.push({id:OR,type:0,allow:String(V),deny:'0'});
  assert.throws(()=>verifyReviewDestination(h),/unsafe private-channel permissions/);
});
test('one verified message is created, with POST only to private register and exact readback',async()=>{
  const fake=server();
  assert.deepEqual(await publishPrivateLoyaltyReview({token:'test',plan,managed,now,transport:fake.transport}),
    {deliveryVerified:true,action:'created'});
  assert.equal(fake.calls.filter(c=>c.method!=='GET').length,1);
  assert.ok(fake.calls.some(c=>c.p==='/channels/'+C+'/messages/'+MSG&&c.method==='GET'));
});
test('existing exact bot message is updated in place; duplicate or forged marker is never overwritten',async()=>{
  const existing=stored(buildReviewEmbed(plan,managed,now));
  const fake=server({history:[existing]});
  assert.equal((await publishPrivateLoyaltyReview({token:'test',plan,managed,now,transport:fake.transport})).action,'updated');
  assert.deepEqual(fake.calls.filter(c=>c.method!=='GET').map(c=>c.method),['PATCH']);
  for(const history of [[existing,{...existing,id:'123456789012345698'}],[{...existing,author:{id:OTHER,bot:false}}]]){
    const bad=server({history});
    await assert.rejects(publishPrivateLoyaltyReview({token:'test',plan,managed,now,transport:bad.transport}),/unique bot-message ownership/);
    assert.ok(bad.calls.every(c=>c.method==='GET'));
  }
});
test('effective privacy failure prevents publication and mismatched stored contents are not accepted',async()=>{
  const unsafe=server({modify:f=>{f.roles.find(r=>r.id===OR).permissions='8';}});
  await assert.rejects(publishPrivateLoyaltyReview({token:'test',plan,managed,now,transport:unsafe.transport}),/unapproved effective Administrator/);
  assert.ok(unsafe.calls.every(c=>c.method==='GET'));
  const bad=server({mutateReadback:true});
  await assert.rejects(publishPrivateLoyaltyReview({token:'test',plan,managed,now,transport:bad.transport}),/stored message did not match/);
});
test('the existing dry-run workflow alone enables private review, no new role or record writes',()=>{
  const wf=fs.readFileSync(path.join(__dirname,'../.github/workflows/driver-achievements.yml'),'utf8');
  const src=fs.readFileSync(path.join(__dirname,'../driver-loyalty-roles.js'),'utf8');
  assert.match(wf,/DRIVER_LOYALTY_REVIEW_PUBLISH: \$\{\{ steps.loyalty_mode.outputs.mode == 'dry-run' && 'confirmed' \|\| '' \}\}/);
  assert.match(src,/SYNC_MODE === 'dry-run' && !BATCH_PREFLIGHT && process.env.DRIVER_LOYALTY_REVIEW_PUBLISH === 'confirmed'/);
  assert.match(src,/SYNC_MODE !== 'live' && method !== 'GET'/);
  const body=fs.readFileSync(path.join(__dirname,'../driver-loyalty-review.js'),'utf8');
  assert.doesNotMatch(body,/method==='DELETE'|method==='PUT'/);
});
