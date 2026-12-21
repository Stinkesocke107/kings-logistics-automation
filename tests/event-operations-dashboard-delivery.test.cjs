'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {GUILD}=require('../event-operations-discord-review-source');
const {syncPrivateReview,verifyStoredPrivateReview,seal,open,discover,TITLE}=require('../event-operations-dashboard-delivery');
const {buildEventPrivateReviewEmbed}=require('../event-leadership-dashboard-embed');
const CH='777777777777777770',BOT='777777777777777771',OWNER='777777777777777772',
  CEO='777777777777777773',HEAD='777777777777777774',BOTROLE='777777777777777775',
  DRIVER='777777777777777776',MEMBER='777777777777777777',MSG='777777777777777778';
const SECRET='SYNTHETIC_32_BYTE_KEY_NOT_REAL_'.repeat(2);
const VIEW=1024,SEND=2048,HISTORY=65536;
const ov=(id,allow,deny=0)=>({id,type:0,allow:String(allow),deny:String(deny)});
function harness(){
 const roles=[{id:GUILD,name:'@everyone',permissions:'0'},
  {id:CEO,name:'Founder & CEO',permissions:'8'},{id:HEAD,name:'Head of Events',permissions:'0'},
  {id:BOTROLE,name:'Kings Systems',permissions:'0',managed:true,tags:{bot_id:BOT}},
  {id:DRIVER,name:'Kings Driver',permissions:'0'}];
 const members=[{user:{id:OWNER},roles:[CEO]},{user:{id:BOT,bot:true},roles:[BOTROLE]},
   {user:{id:MEMBER},roles:[HEAD]}];
 const channel={id:CH,guild_id:GUILD,type:0,name:'event-operations',
   permission_overwrites:[ov(GUILD,0,VIEW),ov(HEAD,VIEW|SEND),ov(BOTROLE,VIEW|SEND|HISTORY)]};
 const bot={id:BOT,bot:true},guild={id:GUILD,owner_id:OWNER};
 let messages=[],writes=0,stale=false;
 const get=async(route,opt={})=>{
   if(route==='/users/@me')return bot;
   if(route==='/guilds/'+GUILD)return guild;
   if(route==='/guilds/'+GUILD+'/roles')return roles;
   if(route==='/guilds/'+GUILD+'/members/'+BOT)return members[1];
   if(route==='/guilds/'+GUILD+'/members?limit=1000')return members;
   if(route==='/channels/'+CH)return channel;
   if(route==='/channels/'+CH+'/messages?limit=100')return messages;
   if(route==='/channels/'+CH+'/messages'&&opt.method==='POST'){
     writes++;messages=[{id:MSG,channel_id:CH,author:bot,embeds:structuredClone(opt.body.embeds)}];return {id:MSG};
   }
   if(route==='/channels/'+CH+'/messages/'+MSG){
     if(opt.method==='PATCH'){writes++;if(!stale)messages[0].embeds=structuredClone(opt.body.embeds);}
     return messages[0];
   }
   throw Error('unexpected synthetic route');
 };
 const transport=async(url,opt)=>{
   assert.equal(opt.method,'GET');return new Response(JSON.stringify(await get(url.replace('https://discord.com/api/v10',''))));
 };
 const embed=buildEventPrivateReviewEmbed({},SECRET,Date.parse('2026-12-21T01:00:00Z'));
 return {params:{get,channelId:CH,botId:BOT,guildId:GUILD,roleSecret:CEO+','+HEAD,
   token:'SYNTHETIC',secret:SECRET,embed,transport},channel,members,writes:()=>writes,
   stale:()=>{stale=true;messages[0].embeds[0].description='Old';}};
}
test('private review creates exactly once after full access preflight and history absence; encrypted pointer supports update and lost-ack recovery',async()=>{
 const h=harness(),out=await syncPrivateReview(h.params);
 assert.equal(out.status,'verified');assert.equal(h.writes(),1);
 assert.equal(open(out.pointer,CH,SECRET),MSG);
 assert.equal(await verifyStoredPrivateReview({...h.params,pointer:out.pointer}),true);
 assert.doesNotMatch(JSON.stringify(out.pointer),new RegExp(CH+'|'+MSG));
 assert.throws(()=>open(out.pointer,CH,SECRET+'wrong'),/unverified/);
 assert.equal((await syncPrivateReview({...h.params,pointer:out.pointer})).status,'verified');
 assert.equal(h.writes(),2);
 assert.equal((await syncPrivateReview(h.params)).status,'verified');assert.equal(h.writes(),3);
 h.stale();await assert.rejects(verifyStoredPrivateReview({...h.params,pointer:out.pointer}),/unverified/);
 await assert.rejects(syncPrivateReview({...h.params,pointer:out.pointer}),/unverified/);
 assert.equal(h.writes(),4);
});
test('private review rejects a new human viewer or an invalid channel without publishing',async()=>{
 const h=harness();
 h.channel.permission_overwrites.push(ov(DRIVER,VIEW));
 await assert.rejects(syncPrivateReview(h.params),/unverified/);assert.equal(h.writes(),0);
 const h2=harness();h2.channel.name='wrong-channel';
 assert.equal((await syncPrivateReview(h2.params)).status,'blocked');assert.equal(h2.writes(),0);
});
test('duplicate owned private messages or incomplete history never permit initial creation',async()=>{
 const own=id=>({id,channel_id:CH,author:{id:BOT,bot:true},embeds:[{title:TITLE}]});
 await assert.rejects(discover(async()=>[own('777777777777777779'),own(MSG)],CH,BOT),/unverified/);
 await assert.rejects(discover(async()=>[{id:MSG,channel_id:'777777777777777780'}],CH,BOT),/unverified/);
});
