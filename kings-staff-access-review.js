'use strict';
// Staff role/access reconciliation is advisory. Current roles are NOT a
// confirmed appointment register. No user/role/channel IDs in the result.
const {normalizeRole,resolveStaffHierarchyRoles,staffRoleDetails,EXTERNAL_STAFF_ROLE_IDS,externalStaffRoleId}=require('./kings-staff-role-source');
const {basePermissions,effectiveChannelPermissions}=require('./discord-permission-audit');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const ID=/^[1-9]\d{16,19}$/;
const VIEW=1n<<10n,ADMIN=1n<<3n;
const CEO=new Set(['founder ceo','ceo founder','ceo','kings founder ceo','kings ceo founder','kings ceo']);
// Exact Discord application identity previously verified for HR; CEO also
// explicitly confirmed Galaxy as the ONLY additional Event Leadership bot.
const GALAXY_BOT='697498867754729482';
const DEPARTMENTS=Object.freeze([
  {label:'Human Resources',id:'1383508442857340969',names:['hr-leadership'],aliases:['hr','human resources']},
  {label:'Events',id:'1551675735633297418',names:['event-leadership','events-leadership'],aliases:['event','events','event department','event coordination']},
  {label:'Media',names:['media-leadership'],aliases:['media','media department']},
  {label:'Add-On',names:['add-on-leadership','addon-leadership'],aliases:['add on','addon','add on department']},
  {label:'Development',names:['development-leadership'],aliases:['development','development department','dev']},
  // Driver Leadership is an existing reporting channel, but its relationship
  // to the reduced Driver Operations department has not been confirmed.
  {label:'Driver Operations',names:['driver-operations-leadership','driver-ops-leadership'],aliases:['driver operations','driver ops']}
]);
const digits=x=>typeof x==='string'&&/^\d+$/.test(x);
const normChannel=x=>normalizeRole(x).replaceAll(' ','-');
const isId=x=>typeof x==='string'&&ID.test(x);
function uniqueNamedRole(roles,label){
  const found=roles.filter(r=>normalizeRole(r.name)===normalizeRole(label));
  return found.length===1?{status:'verified',id:found[0].id}:{status:found.length?'ambiguous':'missing'};
}
function unavailable(reason='SOURCE_UNVERIFIED'){
  return {version:1,source:'discord-staff-role-and-access-observation',status:'unavailable',reason,
    approvedAppointmentSource:'not-configured',automaticRoleChanges:false,identityRecordsStored:false,
    alignment:null,departments:DEPARTMENTS.map(d=>({department:d.label,status:'unavailable'}))};
}
function sourceContext({guild,guildId,members,roles,channels,botId}){
  if(!isId(guildId)||guild?.id!==guildId||!isId(guild.owner_id)||!isId(botId)||
    !Array.isArray(members)||!members.length||!Array.isArray(roles)||!roles.length||!Array.isArray(channels)||!channels.length)
    throw Error('Staff access source unverified');
  const roleMap=new Map(),nameCounts=new Map(),memberMap=new Map(),channelIds=new Set();
  for(const r of roles){
    if(!isId(r?.id)||roleMap.has(r.id)||typeof r.name!=='string'||!digits(r.permissions))
      throw Error('Staff access role metadata unverified');
    roleMap.set(r.id,r);const n=normalizeRole(r.name);nameCounts.set(n,(nameCounts.get(n)||0)+1);
  }
  if(!roleMap.has(guildId))throw Error('Staff access everyone role missing');
  for(const m of members){
    if(!isId(m?.user?.id)||memberMap.has(m.user.id)||!Array.isArray(m.roles)||
      m.roles.some(id=>!roleMap.has(id))||new Set(m.roles).size!==m.roles.length)
      throw Error('Staff access member metadata unverified');
    memberMap.set(m.user.id,m);
  }
  if(!memberMap.has(guild.owner_id)||memberMap.get(guild.owner_id).user.bot===true||memberMap.get(botId)?.user?.bot!==true)
    throw Error('Staff access owner or bot identity unverified');
  for(const c of channels){
    if(!isId(c?.id)||channelIds.has(c.id)||c.guild_id!==guildId)
      throw Error('Staff access channel metadata unverified');
    channelIds.add(c.id);
  }
  return {guildId,ownerId:guild.owner_id,botId,roles,members,channels,roleMap,nameCounts,memberMap};
}
function alignment(ctx){
  const {selected,active}=resolveStaffHierarchyRoles(ctx.members,ctx.roles);
  const hierarchy=new Set(selected.map(r=>r.id));
  const leadership=selected.find(r=>r.label==='Leadership').id;
  const greater=new Set(selected.filter(r=>r.label!=='Staff').map(r=>r.id));
  function supplemental(label,predicate){
    const row=uniqueNamedRole(ctx.roles,label);
    return {status:row.status,count:row.status==='verified'?active.filter(m=>m.roles.includes(row.id)&&predicate(m)).length:null};
  }
  return {
    recognizedPositionOutsideHierarchy:active.filter(m=>!m.roles.some(id=>hierarchy.has(id))&&
      staffRoleDetails(m.roles.map(id=>ctx.roleMap.get(id))).some(r=>r.kind==='position')).length,
    advisorOutsideLeadership:supplemental('Advisor',m=>!m.roles.includes(leadership)),
    externalAboveStaff:Object.values(EXTERNAL_STAFF_ROLE_IDS).every(id=>ctx.roleMap.has(id))
      ?{status:'verified',count:active.filter(m=>m.roles.some(externalStaffRoleId)&&m.roles.some(id=>greater.has(id))).length}
      :{status:'missing',count:null},
    trialAboveStaff:supplemental('Trial Staff',m=>m.roles.some(id=>greater.has(id)))
  };
}
function isLeaderName(name,aliases){
  return aliases.some(a=>['manager','head','head of'].some(t=>name===a+' '+t||name===t+' '+a));
}
const EVENT_REPAIR_LABELS=Object.freeze(['FOUNDER_CEO','HEAD_OF_EVENTS','EVENT_MANAGER','EVENT_DIRECTOR','EVENT_TEAM_LEAD','EVENT_PLANNER','EVENT_COORDINATOR']);
function eventRepairLabel(role){
  const n=normalizeRole(role.name);
  if(CEO.has(n))return 'FOUNDER_CEO';
  const work={'event director':'EVENT_DIRECTOR','event team lead':'EVENT_TEAM_LEAD','event planner':'EVENT_PLANNER','event coordinator':'EVENT_COORDINATOR'};
  if(Object.hasOwn(work,n))return work[n];
  if(n.split(' ').includes('manager'))return 'EVENT_MANAGER';
  if(n.split(' ').includes('head'))return 'HEAD_OF_EVENTS';
  return null;
}
function renderEventViewRepair(access){
  const d=access?.eventViewRepair;
  const count=v=>Number.isSafeInteger(v)&&v>=0?String(v):'unknown';
  if(!d)return 'eventViewRepair=unavailable';
  const roleLabels=EVENT_REPAIR_LABELS.flatMap(label=>{
    const statuses=['DENY','UNSET'].filter(status=>d.roles?.some(x=>x?.label===label&&x.status===status));
    return statuses.map(status=>label+':'+status);
  });
  return 'eligibleMemberViewDenials='+count(d.memberDenials)+
    ' eligibleMissingRoleView='+count(d.missingRoleView)+
    ' unclassified='+count(d.unclassified)+
    ' affectedRoleView='+(roleLabels.join(',')||'none');
}
function channelAccess(ctx,d,{diagnoseEventTeam=false}={}){
  const matching=ctx.channels.filter(c=>d.id?c.id===d.id:d.names.includes(normChannel(c.name)));
  const base={department:d.label};
  if(matching.length!==1)return {...base,status:matching.length?'ambiguous-channel':'channel-not-identified'};
  const c=matching[0];
  if(!d.names.includes(normChannel(c.name))||Number(c.type)!==0||!Array.isArray(c.permission_overwrites))
    return {...base,status:'unavailable'};
  const eventWork=new Set(['event director','event team lead','event planner','event coordinator']);
  const exact=d.approvedRoleIds;
  if(exact&&(!Array.isArray(exact)||exact.length<1||new Set(exact).size!==exact.length||exact.some(id=>!ctx.roleMap.has(id))))return {...base,status:'unavailable'};
  const isWork=r=>d.label==='Events'&&!exact&&eventWork.has(normalizeRole(r.name));
  const candidates=ctx.roles.filter(r=>exact?exact.includes(r.id):CEO.has(normalizeRole(r.name))||isLeaderName(normalizeRole(r.name),d.aliases)||isWork(r));
  if(!exact&&candidates.some(r=>ctx.nameCounts.get(normalizeRole(r.name))!==1))
    return {...base,status:'ambiguous-role'};
  const approved=new Set(candidates.map(r=>r.id));
  const departmentRoleCount=exact?candidates.length:candidates.filter(r=>isLeaderName(normalizeRole(r.name),d.aliases)||isWork(r)).length;
  // A role called 'bot' is not a trusted service identity. Only the actual
  // current Kings Systems bot and the specifically approved Galaxy service
  // for HR and Events, plus its verified existing Administrator exception for Development, are. Never trust a role/account display name alone.
  const allowedBot=id=>id===ctx.botId||(id===GALAXY_BOT&&ctx.memberMap.get(id)?.user?.bot===true&&
    (['Human Resources','Events'].includes(d.label)||(d.label==='Development'&&
      Boolean(basePermissions(ctx.guildId,ctx.memberMap.get(id).roles,ctx.roles)&ADMIN))));
  const humanAuthorized=m=>m?.user&&m.user.bot!==true&&(m.user.id===ctx.ownerId||m.roles.some(id=>approved.has(id)));
  let explicitOtherGrants=0,everyoneDenied=false;
  const seen=new Set();
  for(const o of c.permission_overwrites){
    const type=Number(o?.type),key=type+':'+o?.id;
    if(![0,1].includes(type)||!isId(o?.id)||seen.has(key)||!digits(o.allow)||!digits(o.deny)||
      (type===0&&!ctx.roleMap.has(o.id)))return {...base,status:'unavailable'};
    seen.add(key);
    const a=BigInt(o.allow),b=BigInt(o.deny);
    if(a&b)return {...base,status:'unavailable'};
    if(type===0&&o.id===ctx.guildId)everyoneDenied=Boolean((b&VIEW)&&!(a&VIEW));
    if(a&VIEW){
      if(type===0){
        const role=ctx.roleMap.get(o.id);
        const service=role.managed===true&&allowedBot(role.tags?.bot_id)&&ctx.memberMap.get(role.tags?.bot_id)?.roles.includes(role.id);
        if(!approved.has(o.id)&&!service)explicitOtherGrants++;
      }else if(!allowedBot(o.id)&&!humanAuthorized(ctx.memberMap.get(o.id)))explicitOtherGrants++;
    }
  }
  // Opt-in repair diagnosis for this one operational destination only. It
  // retains no identity and is not included in the persisted Staff overview.
  const diagnose=diagnoseEventTeam&&d.label==='Events'&&!exact;
  const repair={memberDenials:0,missingRoleView:0,unclassified:0,roles:[]};
  const affected=new Set();
  let unexpectedHumanViewers=0,unexpectedBotViewers=0,eligibleWithoutAccess=0;
  let botCanView=false,adminBypassHuman=0;
  for(const m of ctx.members){
    const p=basePermissions(ctx.guildId,m.roles,ctx.roles),admin=Boolean(p&ADMIN);
    const effective=effectiveChannelPermissions(c,ctx.guildId,m.user.id,m.roles,p);
    const visible=m.user.id===ctx.ownerId||admin||Boolean(effective&VIEW);
    if(m.user.bot===true){
      if(m.user.id===ctx.botId)botCanView=visible;
      else if(visible&&!allowedBot(m.user.id))unexpectedBotViewers++;
    }else if(humanAuthorized(m)){
      if(!visible){
        eligibleWithoutAccess++;
        if(diagnose){
          const direct=c.permission_overwrites.find(o=>Number(o.type)===1&&o.id===m.user.id);
          if(direct&&(BigInt(direct.deny)&VIEW))repair.memberDenials++;
          else{
            // A role allow wins role denies, and an individual deny wins
            // all role allows. Without a direct deny, the affected eligible
            // person has no effective VIEW grant through their roles.
            const held=candidates.filter(r=>m.roles.includes(r.id));
            const gaps=held.map(r=>{
              const label=eventRepairLabel(r);
              const o=c.permission_overwrites.find(w=>Number(w.type)===0&&w.id===r.id);
              if(!label||o&&(BigInt(o.allow)&VIEW))return null;
              return {label,status:o&&(BigInt(o.deny)&VIEW)?'DENY':'UNSET'};
            });
            if(gaps.length===0||gaps.some(x=>x===null))repair.unclassified++;
            else{
              repair.missingRoleView++;
              for(const gap of gaps){
                const key=gap.label+':'+gap.status;
                if(!affected.has(key)){affected.add(key);repair.roles.push(gap);}
              }
            }
          }
        }
      }
    }else if(visible){
      unexpectedHumanViewers++;
      if(admin)adminBypassHuman++;
    }
  }
  const review=!everyoneDenied||!departmentRoleCount||explicitOtherGrants||unexpectedHumanViewers||
    unexpectedBotViewers||eligibleWithoutAccess||!botCanView;
  return {...base,status:review?'review':'matches-observed-policy',departmentRoleCount,everyoneDenied,
    explicitOtherGrants,unexpectedHumanViewers,unexpectedBotViewers,eligibleWithoutAccess,adminBypassHuman,botCanView,
    ...(diagnose?{eventViewRepair:repair}:{})};
}
const HR_DECISION_ROLE_NAMES=[CEO,new Set(['head of hr','head of human resources','hr head','human resources head']),
  new Set(['hr manager','human resources manager'])];
function isHrLeadershipApproverRole(role){return HR_DECISION_ROLE_NAMES.some(names=>names.has(normalizeRole(role?.name)));}
// Owner-approved #hr-leadership evidence source. Reuse the same effective
// Discord permission evaluator; role-name aliases are exact and must resolve
// to one role per approved position. Return role IDs in memory only.
function verifyHrLeadershipDecisionAccess(input){
  const ctx=sourceContext(input);
  const department=DEPARTMENTS.find(d=>d.label==='Human Resources');
  const roleNames=HR_DECISION_ROLE_NAMES;
  const selected=roleNames.map(names=>ctx.roles.filter(r=>names.has(normalizeRole(r.name))));
  if(selected.some(list=>list.length!==1))throw Error('HR decision approver roles unresolved or ambiguous.');
  const ids=selected.map(list=>list[0].id);
  const c=ctx.channels.find(x=>x.id===department.id);
  if(!c)throw Error('Approved HR Leadership decision source unavailable.');
  const access=channelAccess(ctx,{...department,approvedRoleIds:ids});
  if(access.everyoneDenied!==true)throw Error('HR decision source must deny View Channel to everyone.');
  if(access.status!=='matches-observed-policy'||access.departmentRoleCount!==3)
    throw Error('HR decision source access policy unverified.');
  const bot=ctx.memberMap.get(ctx.botId);
  const base=basePermissions(ctx.guildId,bot.roles,ctx.roles);
  const effective=effectiveChannelPermissions(c,ctx.guildId,ctx.botId,bot.roles,base);
  if(base&ADMIN)throw Error('HR decision source Kings bot administrator bypass unapproved.');
  if(!(effective&(1n<<16n)))
    throw Error('HR decision source bot message history permission unverified.');
  const galaxy=ctx.memberMap.get(GALAXY_BOT);
  if(galaxy){
    const gb=basePermissions(ctx.guildId,galaxy.roles,ctx.roles);
    const ge=effectiveChannelPermissions(c,ctx.guildId,GALAXY_BOT,galaxy.roles,gb);
    if((gb&ADMIN||ge&VIEW)&&(galaxy.user.bot!==true||!(gb&ADMIN)))
      throw Error('HR decision source Galaxy administrator exception unverified.');
  }
  return new Set(ids);
}
// Scoped reuse of the same role/overwrite policy for the Convoy warning destination.
function reviewEventLeadershipAccess(input,{diagnoseEventTeam=false}={}){
  const department=DEPARTMENTS.find(d=>d.label==='Events');
  try{return channelAccess(sourceContext(input),department,{diagnoseEventTeam});}
  catch{return {department:department.label,status:'unavailable'};}
}
// Existing full Staff policy, fresh original Discord metadata, fixed channel.
async function inspectEventLeadershipAccess({get,guildId,botId,channelId,diagnoseEventTeam=false}){
  const department=DEPARTMENTS.find(d=>d.label==='Events');
  const unknown=()=>({department:department.label,status:'unavailable'});
  if(typeof get!=='function'||!isId(guildId)||!isId(botId)||channelId!==department.id)
    return unknown();
  try{
    const [guild,roles,members,channel]=await Promise.all([
      get('/guilds/'+guildId),get('/guilds/'+guildId+'/roles'),
      readCompleteGuildMembers(get,guildId),get('/channels/'+channelId)
    ]);
    if(channel?.id!==channelId)return unknown();
    return reviewEventLeadershipAccess({guild,guildId,roles,members,channels:[channel],botId},{diagnoseEventTeam});
  }catch{return unknown();}
}
async function inspectEventOperationsAccess({get,guildId,botId,channelId,approvedRoleIds}){
  const unknown=()=>({department:'Events',status:'unavailable'});
  if(typeof get!=='function'||!isId(guildId)||!isId(botId)||!isId(channelId)||
     channelId===DEPARTMENTS.find(d=>d.label==='Events').id||!Array.isArray(approvedRoleIds)||
     !approvedRoleIds.length||approvedRoleIds.some(id=>!isId(id)))return unknown();
  try{
    const [guild,roles,members,channel]=await Promise.all([
      get('/guilds/'+guildId),get('/guilds/'+guildId+'/roles'),
      readCompleteGuildMembers(get,guildId),get('/channels/'+channelId)
    ]);
    if(channel?.id!==channelId)return unknown();
    // Exact previously owner-approved command-role IDs, no role-name fallback.
    return channelAccess(sourceContext({guild,guildId,roles,members,channels:[channel],botId}),
      {label:'Events',id:channelId,names:['event-operations'],aliases:[],approvedRoleIds});
  }catch{return unknown();}
}
function eventLeadershipPublicationAllowed(access){
  return access?.department==='Events'&&access.status==='matches-observed-policy'&&
    access.everyoneDenied===true&&access.botCanView===true&&
    Number.isSafeInteger(access.departmentRoleCount)&&access.departmentRoleCount>0&&
    ['explicitOtherGrants','unexpectedHumanViewers','unexpectedBotViewers','eligibleWithoutAccess','adminBypassHuman']
      .every(key=>access[key]===0);
}
function reviewStaffAccess(input){
  try{
    const ctx=sourceContext(input);
    return {version:1,source:'discord-staff-role-and-access-observation',status:'observed',
      approvedAppointmentSource:'not-configured',automaticRoleChanges:false,identityRecordsStored:false,
      alignment:alignment(ctx),departments:DEPARTMENTS.map(d=>channelAccess(ctx,d))};
  }catch{return unavailable();}
}
function renderStaffAccessReview(review){
  if(review?.status!=='observed')return 'Unavailable — complete role, owner and channel permission evidence not verified. No access changes.';
  const a=review.alignment;
  const label=r=>r.status==='verified'?String(r.count):r.status;
  const lines=[
    'Check access exceptions (no automatic changes).',
    'Recognized position without hierarchy: **'+a.recognizedPositionOutsideHierarchy+'**.',
    'Advisor outside Leadership: **'+label(a.advisorOutsideLeadership)+'** · External above Staff: **'+label(a.externalAboveStaff)+'** · Trial above Staff: **'+label(a.trialAboveStaff)+'**.',
    ...review.departments.map(r=>{
      if(!['review','matches-observed-policy'].includes(r.status))return '**'+r.department+':** '+r.status.replaceAll('-',' ')+'.';
      if(r.status==='matches-observed-policy')return '**'+r.department+':** OK.';
      const issues=[['other people',r.unexpectedHumanViewers],['bots',r.unexpectedBotViewers],['missing access',r.eligibleWithoutAccess],['extra grants',r.explicitOtherGrants]].filter(([,n])=>n>0).map(([label,n])=>n+' '+label);
      return '**'+r.department+':** Review'+(issues.length?' · '+issues.join(', '):'')+
        (!r.everyoneDenied?' · everyone deny missing':'')+(!r.departmentRoleCount?' · roles unresolved':'')+(!r.botCanView?' · bot view missing':'')+'.';
    }),
    'Counts may overlap. No appointment source or automatic grants/revocations.'
  ];
  const out=lines.join('\n');
  // Never publish a truncated label that could hide a review condition.
  return out.length<=1024?out:'Access review indicators exceed display limit — authorized CEO/HR review required. No access changes.';
}
module.exports={DEPARTMENTS,GALAXY_BOT,isHrLeadershipApproverRole,verifyHrLeadershipDecisionAccess,reviewEventLeadershipAccess,inspectEventLeadershipAccess,inspectEventOperationsAccess,eventLeadershipPublicationAllowed,renderEventViewRepair,reviewStaffAccess,renderStaffAccessReview,unavailable};
