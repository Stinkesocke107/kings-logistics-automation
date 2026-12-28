'use strict';
// READ ONLY. Verify channel destinations, guild binding and channel types.
// This is intentionally NOT a claim that every event-driven post is fresh.
const API='https://discord.com/api/v10';
const {DEFAULT_GUILD,TARGETS,resolveChannelReference,normalizeChannelName}=require('./kings-discord-channel-source');
// Exact conventional names are discovery hints, not confirmed destinations.
// No channel IDs, actual names, members, permissions or messages are emitted.
const COMMUNITY_HINTS=Object.freeze({
  'welcome':['welcome','welcome-messages','welcome-leave','welcome-and-leave','join-leave'],
  'leave':['leave','goodbye','leave-messages','welcome-leave','welcome-and-leave','join-leave'],
  'verification':['verification','verify','member-verification','community-verification'],
  'suggestions':['suggestions','feedback','suggestions-feedback','suggestions-and-feedback'],
  'moderation-logs':['moderation-logs','mod-logs','moderation-log','mod-log'],
  'blacklist':['blacklist','black-list','blacklist-records'],
  'ticket-entry':['tickets','ticket-panel','ticket-support','support-center','open-a-ticket','create-a-ticket','support-tickets']
});
const SUPPORTER_HINTS=Object.freeze({
  'supporter-wall':['supporter-wall','kings-supporter-wall','supporters-wall','supporters'],
  'supporter-benefits':['supporter-benefits','kings-supporter-benefits','supporter-perks'],
  'boost-thanks':['supporter-thanks','boost-thanks','boost-notifications','server-boosts','server-boost','booster-thanks'],
  'supporter-lounge':['supporter-lounge','kings-supporter-lounge'],
  'supporter-suggestions':['supporter-suggestions','kings-supporter-suggestions']
});
function discoverNamedChannels(channels,guildId,hints){
  const entries=Object.entries(hints);
  const valid=String(guildId)===DEFAULT_GUILD&&Array.isArray(channels)&&channels.length>0&&
    channels.every(c=>c&&/^\d{17,22}$/.test(String(c.id||''))&&typeof c.name==='string'&&
      Number.isInteger(c.type)&&(c.guild_id==null||String(c.guild_id)===String(guildId)))&&
    new Set(channels.map(c=>String(c.id))).size===channels.length;
  if(!valid)return entries.map(([key])=>({key,status:'INVENTORY_UNVERIFIED'}));
  return entries.map(([key,aliases])=>{
    const types=['suggestions','supporter-suggestions'].includes(key)?[0,5,15,16]:[0,5];
    const matches=channels.filter(c=>types.includes(c.type)&&aliases.includes(normalizeChannelName(c.name)));
    return {key,status:matches.length===1?'CANDIDATE_ONLY':matches.length>1?'AMBIGUOUS':'NOT_FOUND_BY_NAME'};
  });
}
function discoverCommunityChannels(channels,guildId){return discoverNamedChannels(channels,guildId,COMMUNITY_HINTS);}
function discoverSupporterChannels(channels,guildId){return discoverNamedChannels(channels,guildId,SUPPORTER_HINTS);}
function verifyChannels(channels,guildId,targets=TARGETS){
  if(!Array.isArray(channels) || !channels.length) throw new Error('Incomplete Discord channel inventory');
  const seen=new Set();
  if(!/^\d{17,22}$/.test(String(guildId)))throw new Error('Invalid guild');
  return targets.map(target=>{
    const result=resolveChannelReference(target,channels,guildId);
    let status=result.status==='resolved'?'VERIFIED':'UNVERIFIED',reason=result.reason;
    if(result.channel){
      if(seen.has(String(result.channel.id))){status='UNVERIFIED';reason='duplicate-mapping';}
      else seen.add(String(result.channel.id));
    }
    // Never return the full channel objects: private channel properties,
    // permission overwrites or IDs must not enter public CI logs.
    return {key:target.key,group:target.group,status,reason};
  });
}
function renderSummary(results){
  const groups=['leadership','public','internal','technical'];
  return groups.map(group=>{
    const arr=results.filter(r=>r.group===group);
    return {group,verified:arr.filter(r=>r.status==='VERIFIED').length,total:arr.length};
  });
}
async function main(){
  const token=process.env.DISCORD_BOT_TOKEN||'';
  const guildId=process.env.DISCORD_GUILD_ID||DEFAULT_GUILD;
  if(!token) throw new Error('Bot configuration unavailable');
  const resp=await fetch(API+'/guilds/'+guildId+'/channels',{
    method:'GET',headers:{Authorization:'Bot '+token,Accept:'application/json'},
    signal:AbortSignal.timeout(15000)
  });
  if(!resp.ok)throw new Error('Discord channel inventory request failed (status withheld)');
  const channels=await resp.json();
  const checks=verifyChannels(channels,guildId);
  for(const item of checks){
    console.log('[Kings Channel Audit] '+item.key+': '+item.status+' ('+item.reason+')');
  }
  for(const group of renderSummary(checks)){
    console.log('[Kings Channel Audit] '+group.group+': '+group.verified+'/'+group.total+' destination mappings verified');
  }
  for(const item of discoverCommunityChannels(channels,guildId)){
    console.log('[Kings Community Discovery] '+item.key+': '+item.status);
  }
  for(const item of discoverSupporterChannels(channels,guildId)){
    console.log('[Kings Supporter Discovery] '+item.key+': '+item.status);
  }
  console.log('Supporter discovery is advisory only: no authorized destination, existing publisher, permission or consent proof.');
  console.log('Community discovery is advisory only: exact conventional name hints, no confirmed GalaxyBot destinations, publisher, access, configuration or case proof.');
  console.log('Note: channel existence does not prove publisher freshness, content correctness, permissions, or unconfigured webhook destinations.');
  if(checks.some(x=>x.status!=='VERIFIED'))throw new Error('Kings configured Discord channel mapping audit incomplete');
}
if(require.main===module)main().catch(()=>{
  console.error('Kings read-only channel inventory check incomplete; private details withheld.');
  process.exitCode=1;
});
module.exports={TARGETS,verifyChannels,renderSummary,discoverCommunityChannels,discoverSupporterChannels};
