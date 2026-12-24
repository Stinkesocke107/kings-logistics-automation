'use strict';
// A single advisory routing guide for existing Kings systems; not a new task
// database, personnel appointment, role assignment or authority to access data.
const RESPONSIBILITIES=Object.freeze([
  Object.freeze({department:'Human Resources',scope:'Recruitment, Driver onboarding, Support & Community; use existing private HR reviews.'}),
  Object.freeze({department:'Events',scope:'Convoy coordination; use the existing Event Leadership worklist and Convoy Center.'}),
  Object.freeze({department:'Media',scope:'Media and creative/design work; Official Streamers remain separate.'}),
  Object.freeze({department:'Add-On',scope:'Coordinate approved add-on work.'}),
  Object.freeze({department:'Development',scope:'Coordinate approved technical and system work.'}),
  Object.freeze({department:'Driver Operations',scope:'Coordinate assigned Driver Operations work; no separate staffing requirement.'})
]);
const FRESH_MS=45*60*1000;
const int=v=>Number.isSafeInteger(v)&&v>=0;
function staffReviewWorklist(organization,summary,{nowMs=Date.now()}={}){
  if(organization?.source!=='live-discord-observed-staff-organization'||!int(organization.hierarchyStaff)||
    !int(organization.staffNeedingPositionDepartmentReview)||organization.staffNeedingPositionDepartmentReview>organization.hierarchyStaff||
    !Array.isArray(organization.supplemental)||!Number.isSafeInteger(nowMs)||nowMs<=0)
    throw Error('Kings Staff responsibility source unverified.');
  const byLabel=new Map();
  for(const role of organization.supplemental){
    if(!['Trial Staff','External Staff','Advisor'].includes(role?.label)||byLabel.has(role.label)||
      !['verified','ambiguous','missing'].includes(role.status))throw Error('Kings Staff role review source invalid.');
    byLabel.set(role.label,role.status);
  }
  if(byLabel.size!==3)throw Error('Kings Staff role review source incomplete.');
  const unclearRoles=[...byLabel].filter(([label,status])=>status==='ambiguous'||(status==='missing'&&label!=='Advisor'))
    .map(([label,status])=>({label,status}));
  const observed=Date.parse(summary?.updatedAt||'');
  const current=summary?.version===1&&summary.mode==='live'&&summary.authority==='discord'&&
    summary.positionSchema==='discord-staff-positions-v2'&&summary.positionBaselineMigrated===false&&summary.baselineCreated===false&&
    int(summary.pendingManualReviews)&&Number.isFinite(observed)&&observed<=nowMs&&nowMs-observed<=FRESH_MS;
  const items=[];
  const coverage=organization.staffNeedingPositionDepartmentReview;
  if(coverage)items.push({key:'position-coverage',area:'Responsible department leadership / HR',count:coverage,
    status:'review',action:'Verify incomplete position or department assignments using the original approved Staff records.'});
  for(const role of unclearRoles)items.push({key:'supplemental-'+role.label.toLowerCase().replaceAll(' ','-'),
    area:'Founder & CEO / authorized leadership',count:null,status:'review',
    action:'Clarify '+role.label+' role identity ('+role.status+').' });
  const external=organization.supplemental.find(r=>r.label==='External Staff');
  if(external?.status==='verified'&&int(external.teamWithoutGeneral)&&int(external.generalWithoutTeam)&&
     external.teamWithoutGeneral+external.generalWithoutTeam>0)
    items.push({key:'external-team-coverage',area:'Responsible Media / Event leadership',count:external.teamWithoutGeneral+external.generalWithoutTeam,
      status:'review',action:'Verify external team/general role alignment; no automatic role assignments.'});
  if(!current)items.push({key:'staff-change-source',area:'Authorized Staff leadership / HR',count:null,status:'unavailable',
    action:'Staff change review journal status not verified; consult the existing producer.'});
  else if(summary.pendingManualReviews>0)items.push({key:'staff-change-journal',area:'Authorized Staff leadership / HR',count:summary.pendingManualReviews,
    status:'review',action:'Review existing unresolved Staff role-change observations in authorized records.'});
  return {version:1,readOnly:true,source:'current-discord-organization-and-existing-staff-change-summary',
    individualAssignments:false,automaticDecisions:false,
    coverageReviewPeople:coverage,unclearRoles,
    changeJournalStatus:current?'verified':'unavailable',pendingStaffChangeObservations:current?summary.pendingManualReviews:null,
    items};
}
function renderStaffWorklist(review){
  if(review?.readOnly!==true||review.version!==1||!Array.isArray(review.items))throw Error('Staff review worklist invalid.');
  const lines=review.items.map(item=>'• '+(item.count===null?'': '**'+item.count+'** — ')+item.action+' ('+item.area+')');
  if(!lines.length)lines.push('No open review indicators in the verified sources.');
  lines.push('Review indicators may overlap. No individual assignments or HR decisions. HR and Event cases remain in their existing workflows.');
  const text=lines.join('\n');
  if(text.length>1024)throw Error('Staff responsibility worklist exceeds embed field limit.');
  return text;
}
function renderResponsibilityRouting(){
  const text=RESPONSIBILITIES.map(row=>'**'+row.department+':** '+row.scope).join('\n')+
    '\n**Authority:** CEO retains Staff appointment decisions. Responsible department leadership coordinates work; Advisor has no additional authority.';
  if(text.length>1024)throw Error('Staff responsibility routing exceeds embed field limit.');
  return text;
}
module.exports={RESPONSIBILITIES,staffReviewWorklist,renderStaffWorklist,renderResponsibilityRouting};
