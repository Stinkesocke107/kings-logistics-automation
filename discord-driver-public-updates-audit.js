'use strict';
// Read-only proof of the unified bot-owned Member Updates channel.
// Legacy webhook post validation is retained for historical evidence only.
// Never log Discord message bodies, member/user IDs, webhook URLs or tokens.
// No personnel state is read, and no Discord POST/PATCH/DELETE can occur.
const {confirmedChannelTarget,resolveChannelReference}=require('./kings-discord-channel-source');
const API='https://discord.com/api/v10';
const GUILD=process.env.DISCORD_GUILD_ID||'1114967437788577792';
const TOKEN=process.env.DISCORD_BOT_TOKEN||'';
const ID=/^\d{15,22}$/;
const ALLOWED_TITLES=new Set([
 '👑 Kings Logistics Member Update',
 '👑 Welcome to the Kings Family!',
 '🎉 Congratulations on Becoming a Kings Driver!'
]);
function valid(id){return ID.test(String(id||''));}
function checkDriverPost(message,webhookId,channelId) {
 if(!valid(webhookId)||!valid(channelId)||
    String(message?.webhook_id||'')!==String(webhookId)||
    String(message?.channel_id||'')!==String(channelId))
   return 'driver-post-publisher-or-location-mismatch';
 if(message.mention_everyone===true||
    (Array.isArray(message.mention_roles)&&message.mention_roles.length>0)||
    (Array.isArray(message.mentions)&&message.mentions.length>1))
   return 'driver-post-broad-mention-detected';
 const embeds=Array.isArray(message.embeds)?message.embeds:[];
 const matching=embeds.filter(e=>ALLOWED_TITLES.has(String(e.title||''))&&
    /^Kings Logistics • Driver Update(?: • Ref [a-f0-9]{24})?$/.test(String(e.footer?.text||'')));
 if(matching.length!==1)return 'driver-update-embed-contract-missing';
 if(!matching[0].description||String(matching[0].description).length>4096)
   return 'driver-update-description-invalid';
 if(matching[0].image?.url){
   try{if(new URL(matching[0].image.url).protocol!=='https:')return 'driver-update-banner-unsafe';}
   catch{return 'driver-update-banner-invalid';}
 }
 return null;
}
async function getJson(url,headers={}){
 const resp=await fetch(url,{
  method:'GET',headers:{Accept:'application/json',...headers},
  signal:AbortSignal.timeout(15000)
 });
 if(!resp.ok)throw Error('discord-get-unavailable');
 const data=await resp.json();
 if(!data||typeof data!=='object')throw Error('discord-get-invalid');
 return data;
}
const MEMBER_TITLES=new Set(['Welcome to Kings Logistics!','Welcome to the Staff Team!',
 'Staff Promotion','Staff Position Update','Staff Department Update','Additional Staff Position',
 'Staff Team Departure','Driver Departure','Kings Logistics Departure','Member Position Update']);
const MEMBER_TARGET=confirmedChannelTarget('staff-public-updates');
function memberCandidate(message,botId){
 return String(message?.author?.id||'')===String(botId)&&Array.isArray(message.embeds)&&
   message.embeds.some(e=>e?.author?.name==='Kings Logistics • Member Updates'||
      /^Kings Logistics • TEST • Ref [a-f0-9]{32}$/.test(String(e?.footer?.text||'')));
}
function checkMemberPost(message,botId,channelId=MEMBER_TARGET.id){
 if(!valid(botId)||String(channelId)!==MEMBER_TARGET.id||!valid(message?.id)||
    String(message?.author?.id||'')!==String(botId)||message?.author?.bot!==true||
    message?.webhook_id||String(message?.channel_id||'')!==String(channelId))
   return 'member-post-publisher-or-location-mismatch';
 const embeds=message.embeds;
 if(!Array.isArray(embeds)||embeds.length!==1)return 'member-post-contract-missing';
 const e=embeds[0],title=String(e.title||''),testOnly=title.startsWith('TEST — ');
 const footer=String(e.footer?.text||'');
 if(!MEMBER_TITLES.has(testOnly?title.slice(7):title)||e.author?.name!=='Kings Logistics • Member Updates'||
    e.color!==0x182DFF||!footer.startsWith('Kings Logistics • '+(testOnly?'TEST':title)+' • Ref ')||
    !/^[a-f0-9]{32}$/.test(footer.split(' • Ref ').at(-1))||
    !Number.isFinite(Date.parse(e.timestamp||'')))
   return 'member-post-contract-missing';
 const match=/^<@(\d{17,20})>$/.exec(testOnly?
   String(message.content||'').replace(/^\*\*TEST ONLY — no member roles have changed\.\*\* /,''):
   String(message.content||''));
 if(!match||message.mention_everyone!==false||!Array.isArray(message.mention_roles)||message.mention_roles.length||
    !Array.isArray(message.mentions)||message.mentions.length>1||
    message.mentions.some(m=>String(m?.id)!==match[1]))return 'member-post-broad-mention-detected';
 const description=String(e.description||'');
 if(testOnly){
   if(match[1]!==String(botId)||message.content!=='**TEST ONLY — no member roles have changed.** <@'+botId+'>'||
      description!=='This is an automated delivery test. The bot is used as an example; this is not a real promotion.')
     return 'member-test-qualification-missing';
 }else{
   if(match[1]===String(botId)||!description.includes('<@'+match[1]+'>')||
      [...description.matchAll(/<@!?(\d+)>/g)].some(m=>m[1]!==match[1])||
      /@everyone|@here/.test(description))return 'member-post-description-invalid';
 }
 if(!Array.isArray(e.fields)||e.fields.length>25||
    new Set(e.fields.map(f=>f?.name)).size!==e.fields.length||
    e.fields.some(f=>!['New role','Previous role','Previous roles','New roles','Department','Position',
       'Previous department','New department','Previous position','New position','Additional position'].includes(f?.name)||
       typeof f.value!=='string'||f.value.length>1024||/<@!?\d+>|@everyone|@here/.test(f.value)))
   return 'member-post-fields-unverified';
 return null;
}
function inspectMemberWindow(messages,botId){
 if(!Array.isArray(messages)||messages.length>100)return {status:'UNVERIFIED',reason:'member-channel-history-unavailable'};
 const related=messages.filter(m=>memberCandidate(m,botId));
 const actual=related.find(m=>!String(m.embeds[0]?.title||'').startsWith('TEST — '));
 const example=related.find(m=>String(m.embeds[0]?.title||'').startsWith('TEST — '));
 const candidate=actual||example;
 if(!candidate)return {status:'UNVERIFIED',reason:'no-unified-publication-in-limited-channel-window'};
 const issue=checkMemberPost(candidate,botId);
 if(issue)return {status:'UNVERIFIED',reason:issue};
 return actual?{status:'VERIFIED',reason:'latest-unified-member-embed-and-mentions-match'}:
   {status:'TEST_ONLY',reason:'explicit-bot-self-test-verified-no-real-member-event-proven'};
}
async function main(){
 if(!TOKEN)throw Error('Discord auth unavailable');
 const headers={Authorization:'Bot '+TOKEN,'User-Agent':'Kings Member Updates Public Audit/1.0'};
 const [channels,bot]=await Promise.all([
   getJson(API+'/guilds/'+GUILD+'/channels',headers),getJson(API+'/users/@me',headers)]);
 const target=resolveChannelReference(MEMBER_TARGET,channels,GUILD);
 if(target.status!=='resolved'||target.channel.type!==0||!valid(bot?.id)||bot.bot!==true)
   throw Error('Confirmed Member Updates destination or bot identity unavailable');
 const messages=await getJson(API+'/channels/'+target.channel.id+'/messages?limit=100',headers);
 const result=inspectMemberWindow(messages,bot.id);
 console.log('[Kings Member Updates Audit] '+result.status+' ('+result.reason+')');
 console.log('Checked newest accessible unified Member Updates publication only; no claim about every historical Driver event.');
 if(result.status==='UNVERIFIED')throw Error('Member public publication content contract failed');
}
if(require.main===module)main().catch(()=>{
 console.error('Kings Member Updates public publication read-only audit incomplete; no Discord changes attempted');
 process.exitCode=1;
});
module.exports={checkDriverPost,ALLOWED_TITLES,checkMemberPost,inspectMemberWindow,MEMBER_TITLES};
