'use strict';
// Offline contracts only. No network, persistence, role writes or candidate data.
const routes=Object.freeze({
  'driver-application': {owner:'HR', fields:['platform','profile-reference','age-eligibility','english-eligibility','rules-confirmation']},
  'private-support-complaint': {owner:'Authorized adult HR leadership (uninvolved)',fields:['subject','category','description']},
  'staff-application': {owner:'HR',fields:['department','position','experience','motivation','eligibility-confirmation']},
  'management-application': {owner:'Authorized leadership',fields:['department','position','experience','motivation','eligibility-confirmation']},
  'partnerships': {owner:'Authorized partnership team',fields:['organization','contact-reference','platform','proposal']},
  'driver-support': {owner:'HR Support & Community; relevant authorized technical team',fields:['support-type','platform','subject','description']},
  'external-application': {owner:'Authorized external-role team',fields:['requested-role','platform','portfolio-reference','motivation']},
  'verification-roles': {owner:'HR Support & Community',fields:['requested-role','platform','verification-reference']}
});
for(const route of Object.values(routes)){Object.freeze(route.fields);Object.freeze(route);}
const externalRoles=Object.freeze(['External Event','Official Streamer','External Media']);
const driverSupportTypes=Object.freeze(['Add-On','Save Edit','Other']);
function supportRoute(id){
  if(typeof id!=='string'||!Object.hasOwn(routes,id))throw Error('Unsupported non-event ticket route');
  const route=routes[id];
  return {id,owner:route.owner,fields:[...route.fields],private:true,decisionLocation:'ticket',
    automaticDecision:false,configured:false,publication:'none'};
}
const supporterCategories=Object.freeze(['Kings Merch','Kings Wear','Kings Collectibles','Kings Plushie','Kings Digital Pack']);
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
module.exports={routes,supportRoute,externalRoles,driverSupportTypes,supporterCategories,supporterPreview,socialAccounts,socialDeliveryPreview,previousClosedUtcMonth};
