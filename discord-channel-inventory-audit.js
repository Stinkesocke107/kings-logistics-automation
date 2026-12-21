'use strict';
// READ ONLY. Verify channel destinations, guild binding and channel types.
// This is intentionally NOT a claim that every event-driven post is fresh.
const API='https://discord.com/api/v10';
const {DEFAULT_GUILD,TARGETS,resolveChannelReference}=require('./kings-discord-channel-source');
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
  console.log('Note: channel existence does not prove publisher freshness, content correctness, permissions, or unconfigured webhook destinations.');
  if(checks.some(x=>x.status!=='VERIFIED'))throw new Error('Kings configured Discord channel mapping audit incomplete');
}
if(require.main===module)main().catch(()=>{
  console.error('Kings read-only channel inventory check incomplete; private details withheld.');
  process.exitCode=1;
});
module.exports={TARGETS,verifyChannels,renderSummary};
