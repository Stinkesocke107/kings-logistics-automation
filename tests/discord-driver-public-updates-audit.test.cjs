'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {checkDriverPost}=require('../discord-driver-public-updates-audit');
const webhook='123456789123456789',channel='1479853315264217202';
const good={webhook_id:webhook,channel_id:channel,mention_everyone:false,mention_roles:[],mentions:[{id:'111111111111111111'}],
 embeds:[{title:'👑 Welcome to the Kings Family!',description:'Please welcome a verified Driver to Kings Logistics.',footer:{text:'Kings Logistics • Driver Update'},image:{url:'https://cdn.example.test/banner.png'}}]};
test('read-only Driver post check recognises existing Kings update title and sender',()=>{
 assert.equal(checkDriverPost(good,webhook,channel),null);
 assert.equal(checkDriverPost({...good,webhook_id:'999999999999999999'},webhook,channel),'driver-post-publisher-or-location-mismatch');
 assert.equal(checkDriverPost({...good,embeds:[]},webhook,channel),'driver-update-embed-contract-missing');
});
test('Discord allowed mentions remain narrowly scoped to one Driver',()=>{
 assert.equal(checkDriverPost({...good,mention_everyone:true},webhook,channel),'driver-post-broad-mention-detected');
 assert.equal(checkDriverPost({...good,mention_roles:['111111111111111111']},webhook,channel),'driver-post-broad-mention-detected');
 assert.equal(checkDriverPost({...good,mentions:[{id:'1'},{id:'2'}]},webhook,channel),'driver-post-broad-mention-detected');
});
test('Driver posts use valid HTTPS banners and do not expose private message text',()=>{
 assert.equal(checkDriverPost({...good,embeds:[{...good.embeds[0],image:{url:'http://cdn.example.test/unsafe.png'}}]},webhook,channel),'driver-update-banner-unsafe');
 const source=fs.readFileSync(path.join(__dirname,'../discord-driver-public-updates-audit.js'),'utf8');
 assert.doesNotMatch(source,/method:\s*['"](?:POST|PATCH|PUT|DELETE)['"]/);
 assert.doesNotMatch(source,/console\.log\([^\n]*description/);
 assert.match(source,/no claim about every historical Driver event/);
});

test('unified actual Member Updates audit binds present bot, fixed channel, one user and actual publisher payload',()=>{
 const {payload,CHANNEL,STAFF_ROLE_ID}=require('../member-updates');
 const {checkMemberPost,inspectMemberWindow}=require('../discord-driver-public-updates-audit');
 const bot='123456789012345679',user='123456789012345680',id='123456789012345681';
 const e={id:user,type:'promotion',b:{driver:false,staff:true,rank:{id:STAFF_ROLE_ID},details:[]},
   a:{driver:false,staff:true,rank:{id:'1378657307986235423'},details:[]},avatar:'https://cdn.discordapp.com/embed/avatars/1.png'};
 const body=payload(e,'123456789012345682','a'.repeat(32),new Date().toISOString());
 const msg={...body,id,channel_id:CHANNEL,author:{id:bot,bot:true},mention_everyone:false,mention_roles:[],mentions:[{id:user}]};
 assert.equal(checkMemberPost(msg,bot),null);
 assert.equal(inspectMemberWindow([msg],bot).status,'VERIFIED');
 assert.equal(checkMemberPost({...msg,webhook_id:webhook},bot),'member-post-publisher-or-location-mismatch');
 assert.equal(checkMemberPost({...msg,channel_id:channel},bot),'member-post-publisher-or-location-mismatch');
 assert.equal(checkMemberPost({...msg,mentions:[{id:bot}]},bot),'member-post-broad-mention-detected');
 assert.equal(inspectMemberWindow([{...msg,author:{id:user,bot:true}}],bot).status,'UNVERIFIED');
 const example={...msg,content:'**TEST ONLY — no member roles have changed.** <@'+bot+'>',mentions:[{id:bot}],
   embeds:[{...msg.embeds[0],title:'TEST — Staff Promotion',description:'This is an automated delivery test. The bot is used as an example; this is not a real promotion.',footer:{text:'Kings Logistics • TEST • Ref '+'b'.repeat(32)}}]};
 assert.equal(checkMemberPost(example,bot),null);
 assert.equal(inspectMemberWindow([example],bot).status,'TEST_ONLY');
 assert.equal(inspectMemberWindow([example,msg],bot).status,'VERIFIED');
 assert.equal(inspectMemberWindow([{...example,content:'<@'+bot+'>'}],bot).status,'UNVERIFIED');
 assert.equal(inspectMemberWindow([],bot).status,'UNVERIFIED');
});
