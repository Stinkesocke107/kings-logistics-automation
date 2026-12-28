'use strict';
// Offline contracts only. No network, persistence, role writes or candidate data.
const routes=Object.freeze({
  'driver-application': {owner:'HR', fields:['platform','profile-reference','age-eligibility','english-eligibility','rules-confirmation']},
  'private-support-complaint': {owner:'Authorized adult HR leadership (uninvolved)',fields:['subject','category','description']},
  'staff-application': {owner:'HR',fields:['department','position','experience','motivation','eligibility-confirmation']},
  'management-application': {owner:'Authorized leadership',fields:['department','position','experience','motivation','eligibility-confirmation']},
  'partnerships': {owner:'Authorized partnership team',fields:['organization','contact-reference','platform','proposal']},
  'driver-support': {owner:'HR Support & Community; relevant authorized technical team',fields:['support-type','platform','subject','description']},
  'external-application': {owner:'Authorized external-role team',fields:['requested-role','platform','portfolio-reference','motivation']}
});
for(const route of Object.values(routes)){Object.freeze(route.fields);Object.freeze(route);}
// The current Ticket Center uses six panel links and two direct non-ticket
// links. Event Support remains owned by the separate Event workstream.
const ticketCenterLayout=Object.freeze([
  {id:'driver-application',title:'Driver Application',kind:'ticket-panel',routes:['driver-application']},
  {id:'staff-community-applications',title:'Staff & Community Applications',kind:'ticket-panel',routes:['staff-application','external-application']},
  {id:'support-center',title:'Support Center',kind:'ticket-panel',routes:['private-support-complaint','management-application']},
  {id:'driver-support',title:'Driver Support',kind:'ticket-panel',routes:['driver-support']},
  {id:'event-support',title:'Event Support',kind:'existing-event-panel',routes:[]},
  {id:'partnerships',title:'Partnerships',kind:'ticket-panel',routes:['partnerships']},
  {id:'role-requests',title:'Role Requests',kind:'direct-no-ticket',routes:[]},
  {id:'help-questions',title:'Help & Questions',kind:'direct-no-ticket',routes:[]}
].map(item=>Object.freeze({...item,routes:Object.freeze(item.routes)})));
const externalRoles=Object.freeze(['External Event','Official Streamer','External Media']);
const driverSupportTypes=Object.freeze(['Add-On','Save Edit','Other']);
function supportRoute(id){
  if(typeof id!=='string'||!Object.hasOwn(routes,id))throw Error('Unsupported non-event ticket route');
  const route=routes[id];
  return {id,owner:route.owner,fields:[...route.fields],private:true,decisionLocation:'ticket',
    automaticDecision:false,configured:false,publication:'none'};
}
const supporterCategories=Object.freeze(['Kings Merch','Kings Wear','Kings Collectibles','Kings Plushie','Kings Digital Pack']);
// Discord documents premium_subscriber as the native Booster-role tag and
// premium_since as an optional nullable member field. Only a unique managed
// native role, not a similarly named custom role, can establish this aggregate.
// The caller must supply the already fully paginated guild member snapshot.
// No identities, dates, number of boosts, purchases or entitlement decisions
// leave this projection. Missing/conflicting evidence is null, never zero.
const snowflake=/^[1-9]\d{16,19}$/;
function discordBoosterCount(roles,members,at){
  const observed=Date.parse(at);
  if(!Number.isFinite(observed)||!Array.isArray(roles)||!roles.length||
     !Array.isArray(members)||!members.length||members.length>20000||
     roles.some(r=>!r||typeof r.id!=='string'||!snowflake.test(r.id))||
     new Set(roles.map(r=>r.id)).size!==roles.length)return null;
  const tagged=roles.filter(r=>r.tags&&Object.hasOwn(r.tags,'premium_subscriber'));
  if(tagged.length!==1||tagged[0].managed!==true||tagged[0].tags.premium_subscriber!==null||
     Object.hasOwn(tagged[0].tags,'bot_id')||Object.hasOwn(tagged[0].tags,'integration_id'))return null;
  const boosterRole=tagged[0].id,knownRoles=new Set(roles.map(r=>r.id)),seen=new Set();
  let count=0;
  for(const m of members){
    if(typeof m?.user?.id!=='string'||!snowflake.test(m.user.id)||seen.has(m.user.id)||
       (m.user.bot!==undefined&&typeof m.user.bot!=='boolean')||
       !Array.isArray(m.roles)||m.roles.some(id=>!knownRoles.has(id))||
       new Set(m.roles).size!==m.roles.length)return null;
    seen.add(m.user.id);
    const holds=m.roles.includes(boosterRole);
    if(Object.hasOwn(m,'premium_since')){
      const stamp=m.premium_since;
      if(stamp!==null&&(typeof stamp!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(stamp)||
        !Number.isFinite(Date.parse(stamp))||Date.parse(stamp)>observed))return null;
      if(holds!==(stamp!==null))return null;
    }
    if(m.user.bot===true){if(holds)return null;continue;}
    if(holds)count++;
  }
  return count;
}
// Unknown or unavailable provider evidence never authorizes a grant OR removal.
// The caller must independently verify provider authenticity before using this preview.
function supporterPreview(evidence){
  if(!evidence||evidence.verified!==true||evidence.complete!==true||
     typeof evidence.activeBoost!=='boolean'||typeof evidence.activeCircle!=='boolean'||
     !Array.isArray(evidence.purchases)||evidence.purchases.some(x=>!supporterCategories.includes(x)))
    return {status:'EVIDENCE_REQUIRED',desiredRoles:null,roleWrites:0};
  const roles=supporterCategories.filter(x=>evidence.purchases.includes(x));
  if(evidence.activeBoost||evidence.activeCircle||roles.length)roles.unshift('Kings Supporter');
  return {status:'HUMAN_REVIEW_REQUIRED',desiredRoles:roles,roleWrites:0};
}
const socialAccounts=Object.freeze({tiktok:'@kings__logistics',instagram:'@kings___logistics'});
// Human observation of a real PostPing delivery; never contacts or replaces the provider.
function socialDeliveryPreview({platform,account,sourceVerified=false,storedDeliveryVerified=false,uniqueDeliveryVerified=false}={}){
  if(!Object.hasOwn(socialAccounts,platform)||socialAccounts[platform]!==account)
    return {status:'ACCOUNT_NOT_CONFIGURED',liveVerified:false};
  const verified=sourceVerified===true&&storedDeliveryVerified===true&&uniqueDeliveryVerified===true;
  return {status:verified?'OBSERVATION_REPORTED':'EVIDENCE_REQUIRED',liveVerified:false};
}
function previousClosedUtcMonth(now=new Date()){
  const d=new Date(now);
  if(!Number.isFinite(d.getTime()))throw Error('Invalid UTC clock');
  return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-1,1)).toISOString().slice(0,7);
}
module.exports={routes,supportRoute,ticketCenterLayout,externalRoles,driverSupportTypes,supporterCategories,discordBoosterCount,supporterPreview,socialAccounts,socialDeliveryPreview,previousClosedUtcMonth};
