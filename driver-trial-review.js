'use strict';
// Discord-first advisory Trial notices; no membership decisions or role writes.
// The existing probation workflow/state is reused. Trial dates are never
// inferred from server joins, VTC membership or the first observation.
const {GUILD_ID}=require('./driver-register-completeness');
const crypto=require('node:crypto');
const {currentDrivers,resolveDriverMembershipRoles,DRIVER_ROLE_ID}=require('./driver-welcome-register-review');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {fetchRoleAuditWindow}=require('./driver-discord-role-evidence');
const {applyMembershipBatch,resolveCurrentRoleGrant}=require('./driver-membership-history');
const {permissionBits}=require('./private-text-reader-permissions');
const {basePermissions,effectiveChannelPermissions}=require('./discord-permission-audit');
const {validateRegisterPage}=require('./driver-loyalty-register');
const {brandMessageContent}=require('./kings-branding');
const ID=/^[1-9]\d{16,19}$/;
const HR_CHANNEL_ID='1383508442857340969';
// Explicitly approved service account, pinned to its official public Discord
// application identity. Never match a username, nickname or generic bot role.
const APPROVED_HR_SERVICE_BOT_ID='697498867754729482';
const approvedServiceBot=m=>m?.user?.bot===true&&m.user.id===APPROVED_HR_SERVICE_BOT_ID;
const DAY=86400000;
const LOOKBACK=44*DAY;
const VIEW=1n<<10n, SEND=1n<<11n, HISTORY=1n<<16n, ADMIN=1n<<3n;
const norm=v=>String(v||'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const HR_NAMES=new Set(['head of hr','hr manager','head of human resources','human resources manager',
  'founder ceo','ceo founder','ceo','kings founder ceo','kings ceo founder','kings ceo']);
function trialRole(roles) {
  try{return resolveDriverMembershipRoles(roles,{requireTrial:true}).trialRole;}
  catch{throw Error('Authoritative Kings Trial role unavailable or ambiguous.');}
}
const HEX=/^[a-f0-9]{64}$/;
const validDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
function emptyTrialEvidence(){return {version:1,roleId:null,active:[]};}
function validateTrialEvidence(evidence){
  if(!evidence||evidence.version!==1||!(evidence.roleId===null||ID.test(evidence.roleId))||
    !Array.isArray(evidence.active)||new Set(evidence.active.map(r=>r?.key)).size!==evidence.active.length||
    evidence.active.some(row=>!row||!HEX.test(row.key)||!validDate(row.joinedAt)||!validDate(row.grantedAt)||
      !ID.test(row.grantEventId)||!validDate(row.observedAt)||row.joinedAt>row.grantedAt||
      row.grantedAt>row.observedAt||
      Number((BigInt(row.grantEventId)>>22n)+1420070400000n)!==Date.parse(row.grantedAt))||
    (evidence.roleId===null&&evidence.active.length))throw Error('Invalid Driver Trial evidence; refusing to reset.');
  return evidence;
}
function sealTrialEvidence(evidence,key){
  validateTrialEvidence(evidence);
  if(!Buffer.isBuffer(key)||key.length!==32)throw Error('Driver Trial evidence key unavailable.');
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(evidence),'utf8'),cipher.final()]);
  return {version:1,encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),
    authTag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
}
function openTrialEvidence(envelope,key){
  try{
    if(envelope?.version!==1||envelope.encrypted!==true||envelope.algorithm!=='aes-256-gcm'||
       !Buffer.isBuffer(key)||key.length!==32)throw Error('invalid');
    const dc=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(envelope.iv,'base64'));
    dc.setAuthTag(Buffer.from(envelope.authTag,'base64'));
    return validateTrialEvidence(JSON.parse(Buffer.concat([dc.update(Buffer.from(envelope.ciphertext,'base64')),dc.final()]).toString('utf8')));
  }catch{throw Error('Invalid encrypted Driver Trial evidence; refusing to reset.');}
}
function planTrialReview({roles,members,audit,now=new Date(),evidence=emptyTrialEvidence(),keyFor}) {
  if(!(now instanceof Date)||!Number.isFinite(now.getTime())||!Array.isArray(roles)||!Array.isArray(members))
    throw Error('Verified Trial sources required.');
  validateTrialEvidence(evidence);
  const trial=trialRole(roles);
  if(evidence.roleId&&evidence.roleId!==trial.id)throw Error('Driver Trial role identity changed; authorized review required.');
  if(evidence.active.length&&typeof keyFor!=='function')throw Error('Driver Trial evidence key unavailable.');
  const roster=currentDrivers(roles,members);
  const {history}=applyMembershipBatch({history:new Map(),cursor:null},{...audit,roleId:trial.id,now});
  const byId=new Map(members.map(m=>[m.user.id,m])),prior=new Map(evidence.active.map(r=>[r.key,r]));
  const rows=[];
  for(const entry of roster.filter(d=>d.role==='Trial')){
    const member=byId.get(entry.discordId);
    const joined=Date.parse(member?.joined_at||'');
    const joinedAt=Number.isFinite(joined)?new Date(joined).toISOString():null;
    const evidenceKey=keyFor?keyFor('discord-trial-evidence-v1:'+trial.id,entry.discordId):null;
    const previous=prior.get(evidenceKey);
    const {grantedAt,grantEventId}=resolveCurrentRoleGrant({events:history.get(entry.discordId)?.events||[],
      joinedAt,prior:previous,now,lookbackMs:LOOKBACK});
    const grant=Date.parse(grantedAt||'');
    const status=!grantedAt?'unverified':now.getTime()-grant<120000?'settling':now.getTime()>=grant+7*DAY?'due':'in-progress';
    // Daily refresh is enough for the 44-day overlapping lookback; avoid
    // extra hourly Git commits when the verified grant is unchanged.
    const observedAt=previous&&previous.grantEventId===grantEventId&&previous.joinedAt===joinedAt&&
      Date.parse(previous.observedAt)<=now.getTime()&&now.getTime()-Date.parse(previous.observedAt)<DAY?
      previous.observedAt:now.toISOString();
    rows.push({discordId:entry.discordId,status,grantedAt,joinedAt,grantEventId,evidenceKey,observedAt});
  }
  return rows.sort((a,b)=>a.discordId.localeCompare(b.discordId));
}
function verifyHrDestination({channel,roles,members,botId,ownerId}){
  if(channel?.id!==HR_CHANNEL_ID||channel.guild_id!==GUILD_ID||Number(channel.type)!==0||
     !Array.isArray(channel.permission_overwrites)||!ID.test(botId)||!ID.test(ownerId)||
     !Array.isArray(roles)||!Array.isArray(members))
    throw Error('HR Trial destination identity or privacy unverified.');
  const byId=new Map(),names=new Map();
  for(const role of roles){
    if(!ID.test(role?.id)||typeof role.name!=='string'||byId.has(role.id))throw Error('HR Trial role metadata unverified.');
    permissionBits(role.permissions,'HR Trial');
    byId.set(role.id,role);const n=norm(role.name);names.set(n,(names.get(n)||0)+1);
  }
  if(!byId.has(GUILD_ID)||(permissionBits(byId.get(GUILD_ID).permissions,'HR Trial')&ADMIN))
    throw Error('HR Trial everyone Administrator protection unverified.');
  const allowed=id=>HR_NAMES.has(norm(byId.get(id)?.name))&&names.get(norm(byId.get(id)?.name))===1;
  const everyone=channel.permission_overwrites.filter(o=>Number(o.type)===0&&o.id===GUILD_ID);
  if(everyone.length!==1||!(permissionBits(everyone[0].deny,'HR Trial')&VIEW)||
     (permissionBits(everyone[0].allow,'HR Trial')&VIEW))
    throw Error('HR Trial destination must deny everyone View Channel.');
  const seen=new Set(),byMember=new Map();
  for(const member of members){
    if(!ID.test(member?.user?.id)||!Array.isArray(member.roles)||member.roles.some(id=>!byId.has(id))||byMember.has(member.user.id))
      throw Error('HR Trial member permissions unverified.');
    byMember.set(member.user.id,member);
  }
  const humanAuthorized=m=>m?.user&&m.user.bot!==true&&(m.user.id===ownerId||m.roles.some(allowed));
  const approvedManagedBot=id=>id===botId||approvedServiceBot(byMember.get(id));
  for(const o of channel.permission_overwrites){
    const type=Number(o.type),key=type+':'+o.id;
    if(!ID.test(o.id)||![0,1].includes(type)||seen.has(key)||
       (type===0&&!byId.has(o.id)))throw Error('HR Trial permission overwrite unverified.');
    seen.add(key);
    const a=permissionBits(o.allow,'HR Trial'),d=permissionBits(o.deny,'HR Trial');
    if(a&d)throw Error('HR Trial overlapping permission overwrite.');
    if(a&VIEW){
      if(type===0&&!allowed(o.id)&&!approvedManagedBot(String(byId.get(o.id)?.tags?.bot_id||'')))
        throw Error('HR Trial destination has an unapproved role view grant.');
      if(type===1&&o.id!==botId&&!approvedServiceBot(byMember.get(o.id))&&!humanAuthorized(byMember.get(o.id)))
        throw Error('HR Trial destination has an unapproved member view grant.');
    }
  }
  let botReady=false;
  const blocked={humanAdmin:0,botAdmin:0,humanView:0,botView:0};
  for(const m of members){
    const base=basePermissions(GUILD_ID,m.roles,roles);
    const effective=effectiveChannelPermissions(channel,GUILD_ID,m.user.id,m.roles,base);
    const admin=Boolean(base&ADMIN);
    if(m.user.id===botId){
      botReady=m.user.bot===true&&(admin||(effective&(VIEW|SEND|HISTORY))===(VIEW|SEND|HISTORY));
      continue;
    }
    if(m.user.id===ownerId||approvedServiceBot(m))continue;
    if((admin||Boolean(effective&VIEW))&&!humanAuthorized(m)){
      const key=m.user.bot===true?(admin?'botAdmin':'botView'):(admin?'humanAdmin':'humanView');
      blocked[key]++;
    }
  }
  if(Object.values(blocked).some(n=>n>0))
    throw Error('HR Trial destination unapproved effective access: Administrator accounts (human='+blocked.humanAdmin+
      ', other bots='+blocked.botAdmin+'); channel viewers without Administrator (human='+blocked.humanView+
      ', other bots='+blocked.botView+').');
  if(!botReady)throw Error('HR Trial bot read, send or history permission unverified.');
  return true;
}
function makeNotice(row,key){
  const at=row.grantedAt&&Math.floor(Date.parse(row.grantedAt)/1000);
  const due=at&&at+7*86400;
  return brandMessageContent([
    row.status==='due'?'**Kings Driver Trial — 7 Days Reached**':'**Kings Driver Trial — Start Date Needs Verification**',
    'Discord ID: '+row.discordId,
    row.status==='due'?'Verified Kings Trial role grant: <t:'+at+':F>\n7-day review due: <t:'+due+':F>':
      'Current Kings Trial role verified, but a reliable current role grant date is unavailable. Check the original HR ticket; no date has been assumed.',
    'Information only. All probation handling and decisions take place in the relevant HR ticket. No reply, command or reaction is required here. No roles are changed automatically.',
    'Trial notice reference: '+key
  ].join('\n'));
}
async function runDriverTrialReview({token,mode='preview',state,saveState,keyFor,transport=fetch,now=new Date(),onSourceSummary=()=>{}}={}){
  if(!token||!['preview','live'].includes(mode)||!state||!Array.isArray(state.notified)||
     typeof saveState!=='function'||typeof keyFor!=='function'||typeof onSourceSummary!=='function')throw Error('Trial review configuration invalid.');
  const guild='/guilds/'+GUILD_ID,route='/channels/'+HR_CHANNEL_ID,messages=route+'/messages';
  async function call(p,method='GET',body){
    const read=p==='/users/@me'||p===guild||p===guild+'/roles'||p.startsWith(guild+'/members?')||
      p.startsWith(guild+'/audit-logs?')||p===route||p.startsWith(messages+'?')||
      ((p.startsWith(guild+'/members/')||p.startsWith(messages+'/'))&&ID.test(p.split('/').at(-1)));
    if(!(method==='GET'&&read)&&!(mode==='live'&&method==='POST'&&p===messages))
      throw Error('Trial review route outside authorized scope.');
    const reply=await transport('https://discord.com/api/v10'+p,{method,
      headers:{Authorization:'Bot '+token,Accept:'application/json','Content-Type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!reply?.ok)throw Error('Trial review Discord '+method+' HTTP '+Number(reply?.status||0)+'.');
    return reply.json();
  }
  const get=p=>call(p);
  const [bot,guildData,roles,members,channel]=await Promise.all([
    get('/users/@me'),get(guild),get(guild+'/roles'),readCompleteGuildMembers(get,GUILD_ID),get(route)
  ]);
  if(bot?.bot!==true||!ID.test(bot.id)||guildData?.id!==GUILD_ID||!ID.test(guildData.owner_id))
    throw Error('Trial review guild or bot identity unverified.');
  const audit=await fetchRoleAuditWindow(get,GUILD_ID,{since:new Date(now.getTime()-LOOKBACK),maxPages:100});
  const previousEvidence=state.trialEvidence??emptyTrialEvidence();
  const role=trialRole(roles);
  const rows=planTrialReview({roles,members,audit,now,evidence:previousEvidence,keyFor});
  const nextEvidence=validateTrialEvidence({version:1,roleId:role.id,active:rows.filter(r=>r.grantedAt).map(r=>({
    key:r.evidenceKey,joinedAt:r.joinedAt,grantedAt:r.grantedAt,grantEventId:r.grantEventId,observedAt:r.observedAt
  })).sort((a,b)=>a.key.localeCompare(b.key))});
  const counts={mode,trialOnly:rows.length,inProgress:rows.filter(r=>r.status==='in-progress').length,
    settling:rows.filter(r=>r.status==='settling').length,due:rows.filter(r=>r.status==='due').length,unverified:rows.filter(r=>r.status==='unverified').length,
    sent:0,recovered:0,deferred:0,verifiedGrantEvidence:nextEvidence.active.length,
    storedGrantEvidence:previousEvidence.active.length,evidenceUpdated:false};
  // Publish only aggregate source counts before the separate privacy gate.
  // Even a blocked preflight gives a verifiable current Trial source result.
  onSourceSummary({...counts});
  verifyHrDestination({channel,roles,members,botId:bot.id,ownerId:guildData.owner_id});
  // Aggregate proof only: the exact authorized service bot is present and
  // has the previously reported Administrator bypass. No identity in logs.
  const approvedService=members.find(approvedServiceBot);
  counts.approvedServiceBotPresent=Boolean(approvedService);
  counts.approvedServiceBotAdministrator=Boolean(approvedService&&
    (basePermissions(GUILD_ID,approvedService.roles,roles)&ADMIN));
  const known=new Set(state.notified.map(x=>x.key));
  const pending=rows.filter(r=>['due','unverified'].includes(r.status)).map(row=>({row,key:
    keyFor('discord-trial-v2:'+row.discordId,row.grantedAt||'unverified:'+String(row.joinedAt||'unknown'))}))
    .filter(x=>!known.has(x.key));
  counts.pending=pending.length;
  if(mode==='preview')return counts;
  if(JSON.stringify(previousEvidence)!==JSON.stringify(nextEvidence)){
    state.trialEvidence=nextEvidence;
    saveState(state);
    counts.storedGrantEvidence=nextEvidence.active.length;
    counts.evidenceUpdated=true;
  }
  if(!pending.length)return counts;
  const capped=pending.slice(0,10);
  counts.deferred=pending.length-capped.length;
  // Recover a successful Discord delivery after a failed state commit.
  // Never send when channel history is incomplete or a matching marker is forged.
  const markers=new Map(),expected=new Map(capped.map(x=>[x.key,makeNotice(x.row,x.key)]));
  let before='',complete=false;
  for(let page=0;page<50;page++){
    const batch=await get(messages+'?limit=100'+(before?'&before='+before:''));
    before=validateRegisterPage(batch,before);
    for(const msg of batch){
      const match=/Trial notice reference: ([a-f0-9]{64})/.exec(String(msg.content||''));
      if(!match||!expected.has(match[1]))continue;
      if(msg.author?.id!==bot.id||msg.author.bot!==true||msg.webhook_id||
         msg.channel_id!==HR_CHANNEL_ID||msg.content!==expected.get(match[1])||markers.has(match[1]))
        throw Error('Trial reminder history ambiguous; no new delivery.');
      markers.set(match[1],msg.id);
    }
    if(batch.length<100){complete=true;break;}
  }
  if(!complete)throw Error('Trial reminder history exceeds safe scan limit.');
  const originalAuditIds=new Set(audit.entries.map(event=>event.id));
  for(const {row,key} of capped){
    const current=await get(guild+'/members/'+row.discordId);
    if(current?.user?.id!==row.discordId||currentDrivers(roles,[current]).every(d=>d.role!=='Trial')||
       (row.joinedAt&&Date.parse(current.joined_at)!==Date.parse(row.joinedAt)))
      throw Error('Trial membership changed during review; retry next run.');
    // A remove/regrant may leave the same role visible in the roster. Recheck
    // new audit events affecting the Trial or Driver role before delivery.
    const recent=await fetchRoleAuditWindow(get,GUILD_ID,{since:new Date(now.getTime()-5*60000),maxPages:100});
    if(recent.entries.some(event=>!originalAuditIds.has(event.id)&&event.target_id===row.discordId&&
      event.changes?.some(change=>['$add','$remove'].includes(change.key)&&change.new_value?.some(r=>r.id===role.id||r.id===DRIVER_ROLE_ID))))
      throw Error('Driver Trial role evidence changed during review; retry next run.');
    let id=markers.get(key);
    if(!id){
      const sent=await call(messages,'POST',{content:expected.get(key),nonce:key.slice(0,25),enforce_nonce:true,allowed_mentions:{parse:[]}});
      id=sent?.id;
    }
    if(!ID.test(id))throw Error('Trial reminder delivery identity unverified.');
    const result=await get(messages+'/'+id);
    if(result?.id!==id||result.author?.id!==bot.id||result.author.bot!==true||result.channel_id!==HR_CHANNEL_ID||
       result.webhook_id||result.content!==expected.get(key))throw Error('Trial reminder readback unverified.');
    if(markers.has(key))counts.recovered++;else counts.sent++;
    state.notified.push({key,notifiedAt:now.toISOString()});
    if(!state.initializedAt)state.initializedAt=now.toISOString();
    saveState(state);
  }
  return counts;
}
module.exports={planTrialReview,verifyHrDestination,runDriverTrialReview,makeNotice,HR_CHANNEL_ID,APPROVED_HR_SERVICE_BOT_ID,emptyTrialEvidence,sealTrialEvidence,openTrialEvidence};

