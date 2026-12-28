'use strict';
// Deployment-neutral Galaxy setup preview. No ticket, channel, role or API writes.
const {routes,supportRoute,ticketCenterLayout,externalRoles,driverSupportTypes}=require('./kings-non-event-contracts');
const fields={
 'platform':['Platform','TruckersMP, HaulMP, or another supported platform','short',100,true],
 'profile-reference':['Profile reference','Link or platform ID; never share your password.','short',200,true],
 'age-eligibility':['Are you at least 13 years old?','Yes or No; do not enter your full date of birth.','short',10,true],
 'english-eligibility':['Do you understand basic English?','Yes or No','short',10,true],
 'rules-confirmation':['Do you meet the Kings requirements?','Confirm rules and exclusive official Kings Driver membership.','paragraph',300,true],
 'subject':['Subject','Briefly describe your request.','short',100,true],
 'category':['Request category','Private support, complaint or another confidential matter.','short',100,true],
 'description':['Additional details','Only share information relevant to this ticket.','paragraph',1000,true],
 'department':['Department','HR, Creative, Driver Services, Development, or another current department.','short',100,true],
 'position':['Requested position','Enter the current open position you are applying for.','short',100,true],
 'experience':['Relevant experience','Tell us briefly about your relevant experience.','paragraph',800,true],
 'motivation':['Motivation','Why would you like to take on this role?','paragraph',800,true],
 'eligibility-confirmation':['Do you meet the requirements?','Confirm the applicable age, membership and role requirements.','paragraph',300,true],
 'organization':['Organization name','Your official organization name.','short',100,true],
 'contact-reference':['Official contact','Official website, Discord invite, or other public contact reference.','short',200,true],
 'proposal':['Partnership proposal','Briefly describe the proposed partnership.','paragraph',800,true],
 'support-type':['Support type','Add-On, Save Edit or Other.','short',100,true],
 'requested-role':['Requested role','Enter the role you are requesting.','short',100,true],
 'portfolio-reference':['Portfolio or reference','Relevant public examples, if available.','short',300,false]
};
const copy={
 'driver-application':['Driver Application','Apply to become an official Kings Driver.','Welcome to your Driver Application. Our HR Team will review your application and confirm the next steps here. Please do not open duplicate applications.'],
 'private-support-complaint':['Private Support / Complaint','Confidential support or a private complaint.','Welcome to your private support ticket. An uninvolved authorized adult member of HR leadership will review your concern. If a team member is involved in the concern, request an uninvolved reviewer here.'],
 'staff-application':['Staff / High Staff Application','Apply for an available Staff or High Staff position.','Thank you for your interest in joining our Staff Team. HR will review your application and discuss the next steps in this ticket.'],
 'management-application':['Management / Leadership Application','Apply for an available Management or Leadership position.','Thank you for your interest in Kings Leadership. Authorized Leadership will review your application here.'],
 'partnerships':['Partnerships','Submit a partnership inquiry.','Thank you for contacting Kings Logistics. The authorized partnership team will review your proposal and respond in this ticket.'],
 'driver-support':['Driver Support','Get help with Add-On, Save Edit or other Driver matters.','Welcome to Driver Support. HR Support & Community will direct your request to the authorized team. Please describe the issue and provide only relevant information.'],
 'external-application':['External Applications','Apply for an approved external role.','Thank you for your interest in supporting Kings Logistics. The responsible team will review your external role application here. Official Streamer applications require current Kings Driver membership.']
};
const panel={title:'Kings Ticket Center',description:'Choose the area that best matches your request. Use Role Requests or Help & Questions directly without opening a ticket. For private matters, use one ticket per issue and be respectful. Do not share passwords, payment details or unnecessary personal information. Our team will respond when available.'};
const panelDescription={
 'driver-application':'Apply to become an official Kings Driver.',
 'staff-community-applications':'Apply for an open internal Staff or approved external role.',
 'support-center':'Contact authorized HR Support & Community or Leadership for a private matter.',
 'driver-support':'Get assistance from the relevant authorized Driver Support team.',
 'partnerships':'Contact our authorized partnership team.'
};
function buildPanel(){
 const items=Object.keys(routes).map(id=>{
  const r=supportRoute(id), c=copy[id];
  if(!c||!Array.isArray(c)||c.length!==3)throw Error('Missing support copy');
  const form=r.fields.map(key=>{
   const f=fields[key];if(!f)throw Error('Missing support field');
   const [label,placeholder,style,maxLength,required]=f;
   const tailored=key==='requested-role'&&id==='external-application'?externalRoles.join(', '):key==='support-type'?driverSupportTypes.join(', '):placeholder;
   if(label.length>45||tailored.length>100||maxLength<1||maxLength>4000)throw Error('Support field exceeds conservative modal limits');
   return {id:key,label,placeholder:tailored,style,maxLength,required};
  });
  if(form.length>5||new Set(form.map(x=>x.id)).size!==form.length)throw Error('Invalid support modal');
  const target=ticketCenterLayout.find(p=>p.routes.includes(id));
  if(!target||target.kind!=='ticket-panel')throw Error('Missing current ticket panel');
  const openingMessage=c[2]+' Please keep further details and all decisions in this ticket.';
  return {id,panelId:target.id,title:c[0],description:c[1],openingMessage,welcomeEmbed:{title:c[0],description:openingMessage},
   owner:r.owner,private:true,form,automaticDecision:false,configured:false};
 });
 const entries=ticketCenterLayout.map(({id,title,kind})=>({id,title,kind,url:null,destinationVerified:false}));
 const panels=ticketCenterLayout.filter(p=>p.kind==='ticket-panel').map(p=>({id:p.id,title:p.title,description:panelDescription[p.id],routeIds:[...p.routes],configured:false}));
 if(panels.flatMap(p=>p.routeIds).length!==items.length||new Set(panels.flatMap(p=>p.routeIds)).size!==items.length)throw Error('Duplicate or missing ticket panel route');
 return {status:'SETUP_PREVIEW_ONLY',...panel,entries,panels,items,liveVerified:false,eventRoutesIncluded:false,discordWrites:0};
}
function renderPanel(){
 const p=buildPanel(),lines=['# '+p.title,p.description,'','**Offline setup preview. Not a Galaxy import or live configuration.**','','## Ticket Center link buttons (all destinations require confirmation)'];
 for(const e of p.entries)lines.push('- '+e.title+(e.kind==='direct-no-ticket'?' — direct link, no ticket':e.kind==='existing-event-panel'?' — existing Event panel, unchanged':' — ticket panel'));
 lines.push('');
 for(const panel of p.panels){
  lines.push('## '+panel.title,panel.description,'');
  for(const i of p.items.filter(item=>item.panelId===panel.id)){
   lines.push('### '+i.title,i.description,'Owner: '+i.owner,'Welcome embed: '+i.welcomeEmbed.description,'','Form:');
   for(const f of i.form)lines.push('- '+f.label+' ('+f.style+', '+(f.required?'required':'optional')+', max '+f.maxLength+' characters): '+f.placeholder);
   lines.push('');
  }
 }
 return lines.join('\n')+'\n';
}
if(require.main===module)process.stdout.write(process.argv[2]==='--json'?JSON.stringify(buildPanel(),null,2)+'\n':renderPanel());
module.exports={buildPanel,renderPanel};
