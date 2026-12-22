'use strict';
// Confirmed Kings Discord destinations. Identity is the immutable channel ID,
// not its name, visibility or a fuzzy substitute. Pure read-only helpers.
const DEFAULT_GUILD='1114967437788577792';
const SNOWFLAKE=/^\d{17,22}$/;
const TARGETS=Object.freeze([
  ['driver-leadership','1551675577226887229','driver-leadership',[0,5],'leadership'],
  ['hr-leadership','1383508442857340969','hr-leadership',[0,5],'leadership'],
  ['staff-leadership','1551675877178474526','staff-leadership',[0,5],'leadership'],
  ['event-leadership','1551675735633297418','event-leadership',[0,5],'leadership'],
  ['management-leadership','1492936683304517792','management-overview',[0,5],'leadership'],
  ['staff-public-updates','1494095653096128604','member-updates',[0,5],'public'],
  ['public-convoy-announcements','1351613882791366838','convoy-announcements',[0,5],'public'],
  ['convoy-overview','1550619865805754378','convoy-overview',[0,5],'public'],
  ['internal-convoy-reminders','1550997669596631200','convoy-reminders',[0,5],'internal'],
  ['convoy-management-forum','1550619824005062697','convoy-management',[15,16],'internal'],
  ['kings-convoy-source-forum','1506133821693755502','kings-convoys',[15,16],'internal'],
  // Independently verified existing Monitor and Alerts destinations in the
  // production monitoring run preceding this consolidation.
  ['system-monitor','1551773683222057050','system-monitor',[0,5],'technical'],
  ['system-alerts','1551676060645597255','system-alerts',[0,5],'technical']
].map(([key,id,name,types,group])=>Object.freeze({key,id,name,types:Object.freeze(types),group})));
const BY_KEY=new Map(TARGETS.map(t=>[t.key,t]));
function confirmedChannelTarget(key){
  const target=BY_KEY.get(key);
  if(!target)throw Error('Unknown confirmed Kings Discord channel target');
  return target;
}
function normalizeChannelName(value=''){
  return String(value??'').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
}
// A name-only lookup is for a deliberately unpinned reference, not a way to
// replace a missing/misconfigured confirmed ID. Ambiguity is never resolved
// by visibility, role grants or channel position.
function resolveChannelReference(target,channels,guildId){
  const failure=(reason,candidates=[])=>({status:'unverified',reason,channel:null,candidates,nameDiffers:false});
  if(!Array.isArray(channels)||!SNOWFLAKE.test(String(guildId||'')))return failure('invalid-inventory-or-guild');
  if(!target||!Array.isArray(target.types)||!target.types.length||
     (target.id!=null&&!SNOWFLAKE.test(String(target.id)))||
     (target.id==null&&!normalizeChannelName(target.name)))
    return failure('invalid-target');
  const matches=target.id!=null?
    channels.filter(c=>c&&String(c.id)===String(target.id)):
    channels.filter(c=>c&&target.types.includes(c.type)&&normalizeChannelName(c.name)===normalizeChannelName(target.name));
  if(!matches.length)return failure('missing-or-type-mismatch');
  if(matches.length!==1)return failure('ambiguous',matches);
  const channel=matches[0];
  if(!SNOWFLAKE.test(String(channel.id||'')))return failure('invalid-channel-id',matches);
  if(!target.types.includes(channel.type))return failure('missing-or-type-mismatch',matches);
  // A guild-channel list binds omitted guild_id to the requested guild;
  // an explicit inconsistent guild_id is always a hard failure.
  if(channel.guild_id!=null&&String(channel.guild_id)!==String(guildId))
    return failure('guild-mismatch',matches);
  const nameDiffers=Boolean(target.id&&target.name)&&normalizeChannelName(channel.name)!==normalizeChannelName(target.name);
  return {status:'resolved',reason:nameDiffers?'channel-name-differs-id-verified':'channel-exists-correct-type',channel,candidates:matches,nameDiffers};
}
module.exports={DEFAULT_GUILD,TARGETS,confirmedChannelTarget,normalizeChannelName,resolveChannelReference};
