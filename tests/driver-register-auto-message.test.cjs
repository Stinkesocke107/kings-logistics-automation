'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('../driver-register-completeness');
const {formatAutomaticRecord}=require('../driver-identity-register');
const {authorizedRegisterMessage,loadRegister}=require('../driver-loyalty-register');
const {inspectRegisterMessages}=require('../driver-register-format-diagnostics');
const BOT='100000000000000001', OWNER='100000000000000002', DRIVER='100000000000000003',
 HR='100000000000000004', HR_ROLE='100000000000000005';
const scope={botId:BOT,guildId:GUILD_ID,channelId:REGISTER_CHANNEL_ID};
const date=new Date('2024-06-25T18:34:12Z');
const content=formatAutomaticRecord(DRIVER,date);
const botMessage={id:'1300000000000000001',channel_id:REGISTER_CHANNEL_ID,
 author:{id:BOT,bot:true},type:0,edited_timestamp:null,embeds:[],attachments:[],content};
const roles=[{id:GUILD_ID,name:'@everyone',permissions:'0'},
 {id:HR_ROLE,name:'Head of HR',permissions:'0'}];
const members=[{user:{id:HR,bot:false},roles:[HR_ROLE]}];
const channel={id:REGISTER_CHANNEL_ID,guild_id:GUILD_ID,type:0,name:'driver-loyalty-records',
 permission_overwrites:[{id:GUILD_ID,type:0,deny:'1024',allow:'0'},
 {id:HR_ROLE,type:0,allow:String((1n<<10n)|(1n<<16n)),deny:'0'},
 {id:BOT,type:1,allow:'1024',deny:'0'}]};
function mock(messages,selected=channel){
 return async path=>{
   if(path==='/guilds/'+GUILD_ID+'/channels')return [selected];
   if(path==='/guilds/'+GUILD_ID)return {owner_id:OWNER};
   if(path.startsWith('/channels/'+REGISTER_CHANNEL_ID+'/messages?'))return messages;
   throw Error('Unexpected mocked request.');
 };
}
test('automatic message stores only Discord ID and original grant calendar date',()=>{
 assert.equal(content,'discord_id: '+DRIVER+'\nkings_join_date: 25.6.2024');
 assert.equal(authorizedRegisterMessage(botMessage,members,roles,OWNER,scope),true);
 assert.equal(authorizedRegisterMessage(botMessage,members,roles,OWNER),false);
});
test('automatic register authority is limited to authenticated bot, exact channel and format',()=>{
 for(const bad of [
   {...botMessage,author:{id:'100000000000000009',bot:true}},
   {...botMessage,webhook_id:'100000000000000009'},
   {...botMessage,channel_id:'100000000000000009'},
   {...botMessage,edited_timestamp:'2024-07-01T00:00:00Z'},
   {...botMessage,content:content+'\ntruckersmp_id: 12345'},
   {...botMessage,content:content+'\n---\n'+formatAutomaticRecord(HR,date)},
   {...botMessage,content:content+'\n'},
   {...botMessage,embeds:[{title:'Unexpected embed'}]},
   {...botMessage,attachments:[{}]},
   {...botMessage,author:{id:HR,bot:false}}
 ])assert.equal(authorizedRegisterMessage(bad,members,roles,OWNER,scope),false);
 assert.equal(authorizedRegisterMessage(botMessage,members,roles,OWNER,{...scope,channelId:'100000000000000009'}),false);
 assert.equal(authorizedRegisterMessage(botMessage,members,roles,OWNER,{...scope,guildId:'100000000000000009'}),false);
});
test('existing private loader and diagnostics read verified automatic entries',async()=>{
 const get=mock([botMessage]);
 const register=await loadRegister(get,GUILD_ID,roles,members,BOT,{channelId:REGISTER_CHANNEL_ID});
 assert.equal(register.records.get(DRIVER).toISOString(),'2024-06-25T00:00:00.000Z');
 assert.equal(register.identities.get(DRIVER).platformIds.truckersmp,null);
 const diagnostic=await inspectRegisterMessages(get,roles,members,BOT);
 assert.deepEqual(diagnostic.issues,[]);
 assert.equal(diagnostic.validEntries,1);
});
test('duplicate human and automatic records remain fail-closed',async()=>{
 const human={id:'1300000000000000002',author:{id:OWNER,bot:false},content};
 await assert.rejects(loadRegister(mock([human,botMessage]),GUILD_ID,roles,members,BOT,{channelId:REGISTER_CHANNEL_ID}),/Duplicate Loyalty register entry/);
 const diagnostic=await inspectRegisterMessages(mock([human,botMessage]),roles,members,BOT);
 assert.equal(diagnostic.issues.length,1);
});
test('automatic author approval never bypasses private channel permission guard',async()=>{
 const unsafe={...channel,permission_overwrites:[{id:GUILD_ID,type:0,deny:'0',allow:'1024'}]};
 await assert.rejects(loadRegister(mock([botMessage],unsafe),GUILD_ID,roles,members,BOT,{channelId:REGISTER_CHANNEL_ID}),/deny View Channel/);
});

const {publishAutomaticRegisterPlan}=require('../driver-discord-register-publisher');
const DRIVER_ROLE='1204836048845410405';
const currentMember={user:{id:DRIVER,bot:false},roles:[DRIVER_ROLE]};
const plan={create:[{userId:DRIVER,joinedAt:date}]};
const known=new Set([DRIVER]);
function writerMock({messages=[],active=true,badReadback=false,unsafe=false}={}){
 const stored=[...messages], calls=[];
 const selected=unsafe?{...channel,permission_overwrites:[{id:GUILD_ID,type:0,allow:'1024',deny:'0'}]}:channel;
 const route='/channels/'+REGISTER_CHANNEL_ID+'/messages';
 const request=async(path,method,body)=>{
  calls.push({path,method,body});
  if(method==='POST'){
    assert.equal(path,route);
    assert.deepEqual(body,{content,allowed_mentions:{parse:[]}});
    const message={...botMessage,content:body.content};
    stored.unshift(message);
    return message;
  }
  assert.equal(method,'GET');
  if(path==='/users/@me')return {id:BOT,bot:true};
  if(path==='/guilds/'+GUILD_ID+'/roles')return [...roles,{id:DRIVER_ROLE,name:'Kings Driver'}];
  if(path.startsWith('/guilds/'+GUILD_ID+'/members?'))return [currentMember,...members];
  if(path==='/guilds/'+GUILD_ID+'/members/'+DRIVER)
    return active?currentMember:{...currentMember,roles:[]};
  if(path==='/guilds/'+GUILD_ID+'/channels')return [selected];
  if(path==='/guilds/'+GUILD_ID)return {owner_id:OWNER};
  if(path.startsWith(route+'?'))return stored;
  if(path===route+'/'+botMessage.id)return badReadback?{...stored[0],content:'wrong'}:stored[0];
  throw Error('Unexpected mocked request.');
 };
 return {request,stored,calls};
}
test('writer preview never sends requests; missing approval or first membership is blocked',async()=>{
 const api=writerMock();
 assert.deepEqual(await publishAutomaticRegisterPlan({request:api.request,plan,firstMembershipIds:known}),{planned:1,created:0,existing:0});
 await assert.rejects(publishAutomaticRegisterPlan({request:api.request,plan,firstMembershipIds:known,mode:'live'}),/not enabled/);
 await assert.rejects(publishAutomaticRegisterPlan({request:api.request,plan,firstMembershipIds:new Set(),mode:'live',authorization:'confirmed'}),/first-membership/);
 assert.equal(api.calls.length,0);
});
test('writer posts one two-line record, verifies it and does not repost on retry',async()=>{
 const api=writerMock();
 const options={request:api.request,plan,firstMembershipIds:known,mode:'live',authorization:'confirmed'};
 assert.deepEqual(await publishAutomaticRegisterPlan(options),{planned:1,created:1,existing:0});
 assert.deepEqual(await publishAutomaticRegisterPlan(options),{planned:1,created:0,existing:1});
 assert.equal(api.calls.filter(c=>c.method==='POST').length,1);
 assert.equal(api.stored.length,1);
 assert.ok(api.calls.every(c=>['GET','POST'].includes(c.method)));
});
test('writer refuses a changed role or unsafe private channel before posting',async()=>{
 for(const api of [writerMock({active:false}),writerMock({unsafe:true})]){
  await assert.rejects(publishAutomaticRegisterPlan({request:api.request,plan,firstMembershipIds:known,mode:'live',authorization:'confirmed'}));
  assert.equal(api.calls.filter(c=>c.method==='POST').length,0);
 }
});
test('writer blocks conflicting original date and fails a mismatched write readback',async()=>{
 const wrong={...botMessage,content:formatAutomaticRecord(DRIVER,new Date('2023-01-01'))};
 const conflict=writerMock({messages:[wrong]});
 const options={plan,firstMembershipIds:known,mode:'live',authorization:'confirmed'};
 await assert.rejects(publishAutomaticRegisterPlan({...options,request:conflict.request}),/conflicts/);
 assert.equal(conflict.calls.filter(c=>c.method==='POST').length,0);
 const unread=writerMock({badReadback:true});
 await assert.rejects(publishAutomaticRegisterPlan({...options,request:unread.request}),/readback failed/);
 assert.equal(unread.calls.filter(c=>c.method==='POST').length,1);
});
