'use strict';
// Staff Trial is a role-observation clock, never an appointment or HR decision.
// Existing Staff Management producer and existing private HR destination only.
const fs=require('fs');
const path=require('path');
const crypto=require('crypto');
const {GUILD_ID}=require('./driver-register-completeness');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {resolveStaffHierarchyRoles}=require('./kings-staff-role-source');
const {fetchRoleAuditWindow}=require('./driver-discord-role-evidence');
const {applyMembershipBatch}=require('./driver-membership-history');
const {verifyHrDestination,HR_CHANNEL_ID}=require('./driver-trial-review');
const {validateRegisterPage}=require('./driver-loyalty-register');
const {brandMessageContent}=require('./kings-branding');
const ID=/^[1-9]\d{16,19}$/;
const HEX=/^[a-f0-9]{64}$/;
const DAY=86400000,LOOKBACK=44*DAY,TRIAL_DAYS=14;
const DOMAIN='kings-staff-trial-review-v1';
const STATE=path.join(__dirname,'data','staff-trial-review.json');
const SUMMARY=path.join(__dirname,'data','staff-trial-review-summary.json');
// CEO-confirmed actual role label. Kings Trial belongs exclusively to Driver Trial.
const names=new Set(['trial staff']);
const norm=v=>String(v||'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
const validDate=v=>Number.isFinite(time(v))&&new Date(time(v)).toISOString()===v;
function staffTrialRole(roles){
  if(!Array.isArray(roles))throw Error('Staff Trial role source invalid.');
  const found=roles.filter(r=>names.has(norm(r.name)));
  if(found.length>1||(found.length===1&&!ID.test(found[0].id)))throw Error('Staff Trial role ambiguous.');
  return found[0]||null;
}
function makeKey(secret,value){
  if(typeof secret!=='string'||secret.length<32)throw Error('Staff Trial state key unavailable.');
  return crypto.createHmac('sha256',secret).update(DOMAIN+'\0'+JSON.stringify(value)).digest('hex');
}
function emptyState(){return {version:1,roleId:null,active:[],notified:[]};}
function validateState(s){
  if(!s||s.version!==1||!(s.roleId===null||ID.test(s.roleId))||!Array.isArray(s.active)||!Array.isArray(s.notified)||
      new Set(s.active.map(r=>r.key)).size!==s.active.length||new Set(s.notified.map(r=>r.key)).size!==s.notified.length||
      s.active.some(r=>!HEX.test(r.key)||!validDate(r.joinedAt)||!validDate(r.grantedAt)||!ID.test(r.grantEventId)||!validDate(r.observedAt)||
        time(r.joinedAt)>time(r.grantedAt)||time(r.grantedAt)>time(r.observedAt))||
      s.notified.some(r=>!HEX.test(r.key)||!validDate(r.notifiedAt))||
      (s.roleId===null&&(s.active.length||s.notified.length)))
    throw Error('Invalid Staff Trial history; refusing to reset.');
  return s;
}
function encryptionKey(secret){return Buffer.from(makeKey(secret,['encryption']),'hex');}
function encryptState(state,secret){
  validateState(state);
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',encryptionKey(secret),iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(state),'utf8'),cipher.final()]);
  return {version:1,encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),authTag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
}
function decryptState(value,secret){
  try{
    if(value?.version!==1||value.encrypted!==true||value.algorithm!=='aes-256-gcm')throw Error('invalid');
    const dc=crypto.createDecipheriv('aes-256-gcm',encryptionKey(secret),Buffer.from(value.iv,'base64'));
    dc.setAuthTag(Buffer.from(value.authTag,'base64'));
    return validateState(JSON.parse(Buffer.concat([dc.update(Buffer.from(value.ciphertext,'base64')),dc.final()]).toString('utf8')));
  }catch{throw Error('Invalid encrypted Staff Trial history; refusing to reset.');}
}
function loadState(secret){
  if(!fs.existsSync(STATE))return emptyState();
  try{return decryptState(JSON.parse(fs.readFileSync(STATE,'utf8')),secret);}
  catch{throw Error('Invalid encrypted Staff Trial history; refusing to reset.');}
}
function writeJson(file,value){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  // Atomic replace; no plaintext personal data is ever written.
  const temp=file+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(value,null,2)+'\n','utf8');
  fs.renameSync(temp,file);
}
function planStaffTrialReview({roles,members,audit,state,keyFor,now=new Date()}){
  validateState(state);
  if(!(now instanceof Date)||!Number.isFinite(now.getTime())||typeof keyFor!=='function')throw Error('Staff Trial plan configuration invalid.');
  const role=staffTrialRole(roles);
  if(!role)throw Error('Staff Trial role not found.');
  if(state.roleId&&state.roleId!==role.id)throw Error('Staff Trial role identity changed; authorized review required.');
  const {selected,active}=resolveStaffHierarchyRoles(members,roles);
  const validIds=new Set(roles.map(r=>r.id));
  if(members.some(m=>m.roles.some(id=>!validIds.has(id))))throw Error('Staff Trial roster references unknown role.');
  // Generic Staff may coexist with a Trial. Higher tiers + Trial require clarification.
  const elevated=new Set(selected.filter(r=>r.label!=='Staff').map(r=>r.id));
  const {history}=applyMembershipBatch({history:new Map(),cursor:null},{...audit,roleId:role.id,now});
  const old=new Map(state.active.map(row=>[row.key,row])),rows=[],nextActive=[];
  for(const m of active.filter(m=>m.roles.includes(role.id))){
    const id=m.user.id,memberKey=keyFor(['member',role.id,id]),joined=time(m.joined_at),prior=old.get(memberKey);
    const joinedAt=Number.isFinite(joined)?new Date(joined).toISOString():null;
    const previouslyValid=prior&&prior.joinedAt===joinedAt&&time(prior.observedAt)<=now.getTime()&&
      time(prior.observedAt)>=now.getTime()-LOOKBACK;
    const events=history.get(id)?.events||[],last=events.at(-1),previous=events.at(-2);
    let grant=null,grantEventId=null;
    if(last?.active===true){
      const at=time(last.at),repeated=previous?.active===true&&time(previous.at)>=joined;
      // A repeated ADD after an already verified grant without a removal is inconsistent.
      const priorRepeat=previouslyValid&&prior.grantEventId!==last.id&&at>time(prior.grantedAt)&&
        (!previous||previous.active!==false||time(previous.at)<time(prior.grantedAt));
      if(Number.isFinite(joined)&&joined<=at&&at<=now.getTime()&&at>=now.getTime()-LOOKBACK&&!repeated&&!priorRepeat){
        grant=last.at;grantEventId=last.id;
      }
    }else if(!last&&previouslyValid){
      // A complete overlapping audit window and the same server membership
      // preserve the previously verified grant beyond Discord audit retention.
      grant=prior.grantedAt;grantEventId=prior.grantEventId;
    }
    const conflict=m.roles.some(id=>elevated.has(id));
    const status=conflict?'conflict':!grant?'unverified':now.getTime()-time(grant)<120000?'settling':
      now.getTime()>=time(grant)+TRIAL_DAYS*DAY?'due':'in-progress';
    if(grant)nextActive.push({key:memberKey,joinedAt,grantedAt:grant,grantEventId,observedAt:now.toISOString()});
    const noticeKey=keyFor(['notice',role.id,id,status==='due'?'due':status,grantEventId||joinedAt||'unknown']);
    rows.push({discordId:id,joinedAt,grantedAt:grant,grantEventId,status,key:noticeKey});
  }
  return {roleId:role.id,rows:rows.sort((a,b)=>a.discordId.localeCompare(b.discordId)),active:nextActive.sort((a,b)=>a.key.localeCompare(b.key))};
}
function makeNotice(row){
  const at=row.grantedAt&&Math.floor(time(row.grantedAt)/1000);
  const header=row.status==='due'?'Kings Staff Trial — 14 Days Reached':row.status==='conflict'?
    'Kings Staff Trial — Role Combination Needs Review':'Kings Staff Trial — Start Date Needs Verification';
  const details=row.status==='due'?'Verified Trial Staff role grant: <t:'+at+':F>\n14-day review due: <t:'+(at+TRIAL_DAYS*86400)+':F>':
    row.status==='conflict'?'The Trial Staff role and a higher Staff hierarchy role coexist. Please clarify the status in the relevant Staff/HR ticket.':
      'Current Trial Staff role verified, but a reliable grant date is unavailable. Check the original Staff/HR ticket; no date has been assumed.';
  return brandMessageContent(['**'+header+'**','Discord ID: '+row.discordId,details,
    'Information only. Review in the relevant Staff/HR ticket. The authorized CEO/HR leadership decides; no automatic role change, promotion, dismissal or extension. No reply, command or reaction is required here.',
    'Staff Trial notice reference: '+row.key].join('\n'));
}
async function runStaffTrialReview({token,mode='preview',state,saveState,keyFor,transport=fetch,now=new Date(),onSourceSummary=()=>{}}={}){
  validateState(state);
  if(!token||!['preview','live'].includes(mode)||typeof saveState!=='function'||typeof keyFor!=='function')throw Error('Staff Trial configuration invalid.');
  const guild='/guilds/'+GUILD_ID,route='/channels/'+HR_CHANNEL_ID,messages=route+'/messages';
  async function call(p,method='GET',body){
    const read=p==='/users/@me'||p===guild||p===guild+'/roles'||p.startsWith(guild+'/members?')||p.startsWith(guild+'/audit-logs?')||
      p===route||p.startsWith(messages+'?')||((p.startsWith(guild+'/members/')||p.startsWith(messages+'/'))&&ID.test(p.split('/').at(-1)));
    if(!(method==='GET'&&read)&&!(mode==='live'&&method==='POST'&&p===messages))throw Error('Staff Trial route outside authorized scope.');
    const reply=await transport('https://discord.com/api/v10'+p,{method,headers:{Authorization:'Bot '+token,Accept:'application/json','Content-Type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!reply?.ok)throw Error('Staff Trial Discord '+method+' HTTP '+Number(reply?.status||0)+'.');
    try{return await reply.json();}catch{throw Error('Staff Trial Discord response invalid; payload withheld.');}
  }
  const get=p=>call(p);
  const [bot,guildData,roles,members,channel]=await Promise.all([
    get('/users/@me'),get(guild),get(guild+'/roles'),readCompleteGuildMembers(get,GUILD_ID),get(route)
  ]);
  if(bot?.bot!==true||!ID.test(bot.id)||guildData?.id!==GUILD_ID||!ID.test(guildData.owner_id))throw Error('Staff Trial guild or bot identity unverified.');
  const role=staffTrialRole(roles);
  const counts={mode,source:'discord-staff-trial-role',roleStatus:role?'verified':'missing',trialMembers:0,inProgress:0,settling:0,due:0,unverified:0,conflict:0,pending:0,sent:0,recovered:0,deferred:0};
  if(!role){
    counts.deliveryGate='no-role';counts.trialMembers=null;onSourceSummary({...counts});return counts;
  }
  if(state.roleId&&state.roleId!==role.id)throw Error('Staff Trial role identity changed; authorized review required.');
  const audit=await fetchRoleAuditWindow(get,GUILD_ID,{since:new Date(now.getTime()-LOOKBACK),maxPages:100});
  const plan=planStaffTrialReview({roles,members,audit,state,keyFor,now});
  const rows=plan.rows;
  counts.trialMembers=rows.length;counts.inProgress=rows.filter(r=>r.status==='in-progress').length;
  for(const status of ['settling','due','unverified','conflict'])counts[status]=rows.filter(r=>r.status===status).length;
  const known=new Set(state.notified.map(r=>r.key));
  const pending=rows.filter(r=>['due','unverified','conflict'].includes(r.status)&&!known.has(r.key));
  counts.pending=pending.length;onSourceSummary({...counts});
  // Existing HR channel and the exact, previously approved service bot only.
  verifyHrDestination({channel,roles,members,botId:bot.id,ownerId:guildData.owner_id});
  counts.deliveryGate='verified';
  if(mode==='preview')return counts;
  // Save the observed role identity/evidence; no raw identity is persisted.
  state.roleId=role.id;state.active=plan.active;
  saveState(state);
  if(!pending.length)return counts;
  const capped=pending.slice(0,10);counts.deferred=pending.length-capped.length;
  const markers=new Map(),expected=new Map(capped.map(row=>[row.key,makeNotice(row)]));
  let before='',complete=false;
  for(let page=0;page<50;page++){
    const batch=await get(messages+'?limit=100'+(before?'&before='+before:''));
    before=validateRegisterPage(batch,before);
    for(const msg of batch){
      const match=/Staff Trial notice reference: ([a-f0-9]{64})/.exec(String(msg.content||''));
      if(!match||!expected.has(match[1]))continue;
      if(msg.author?.id!==bot.id||msg.author.bot!==true||msg.webhook_id||
        msg.channel_id!==HR_CHANNEL_ID||msg.content!==expected.get(match[1])||markers.has(match[1]))throw Error('Staff Trial notice history ambiguous; no new delivery.');
      markers.set(match[1],msg.id);
    }
    if(batch.length<100){complete=true;break;}
  }
  if(!complete)throw Error('Staff Trial notice history exceeds safe scan limit.');
  const originalAuditIds=new Set(audit.entries.map(event=>event.id));
  const higherIds=new Set(resolveStaffHierarchyRoles(members,roles).selected.filter(r=>r.label!=='Staff').map(r=>r.id));
  for(const row of capped){
    const current=await get(guild+'/members/'+row.discordId);
    if(current?.user?.id!==row.discordId||current.user.bot===true||!Array.isArray(current.roles)||!current.roles.includes(role.id)||
       (row.joinedAt&&time(current.joined_at)!==time(row.joinedAt))||
       (current.roles.some(id=>higherIds.has(id))!==(row.status==='conflict')))throw Error('Staff Trial membership changed during review; retry next run.');
    // A remove/regrant can occur even when the member currently still has
    // the same role. Recheck recent audit evidence immediately before sending.
    const recent=await fetchRoleAuditWindow(get,GUILD_ID,{since:new Date(now.getTime()-5*60000),maxPages:100});
    if(recent.entries.some(event=>!originalAuditIds.has(event.id)&&event.target_id===row.discordId&&
      event.changes?.some(change=>['$add','$remove'].includes(change.key)&&change.new_value?.some(r=>r.id===role.id||higherIds.has(r.id)))))
      throw Error('Staff Trial role evidence changed during review; retry next run.');
    let id=markers.get(row.key);
    if(!id){const sent=await call(messages,'POST',{content:expected.get(row.key),nonce:row.key.slice(0,25),enforce_nonce:true,allowed_mentions:{parse:[]}});id=sent?.id;}
    if(!ID.test(id))throw Error('Staff Trial notice delivery identity unverified.');
    const result=await get(messages+'/'+id);
    if(result?.id!==id||result.author?.id!==bot.id||result.author.bot!==true||result.channel_id!==HR_CHANNEL_ID||result.webhook_id||
      result.content!==expected.get(row.key))throw Error('Staff Trial notice readback unverified.');
    if(markers.has(row.key))counts.recovered++;else counts.sent++;
    state.notified.push({key:row.key,notifiedAt:now.toISOString()});saveState(state);
  }
  return counts;
}
async function main(){
  const token=process.env.DISCORD_BOT_TOKEN,secret=process.env.STAFF_STATE_KEY||process.env.DRIVER_STATE_KEY;
  if(!token||!secret||secret.length<32)throw Error('Staff Trial credentials unavailable.');
  const mode=process.env.STAFF_TRIAL_MODE||'preview',state=loadState(secret);
  let aggregate=null;
  try{
    const result=await runStaffTrialReview({token,mode,state,keyFor:value=>makeKey(secret,value),saveState:s=>writeJson(STATE,encryptState(s,secret)),
      onSourceSummary:counts=>{aggregate=counts;console.log('Staff Trial source: '+JSON.stringify(counts));}});
    writeJson(SUMMARY,{version:1,updatedAt:new Date().toISOString(),...result});
    console.log('Staff Trial review: '+JSON.stringify(result));
  }catch(error){
    if(aggregate)writeJson(SUMMARY,{version:1,updatedAt:new Date().toISOString(),...aggregate,deliveryGate:'blocked-or-incomplete'});
    // No HTTP body, member IDs, usernames, or credential details in CI logs.
    throw error;
  }
}
module.exports={staffTrialRole,planStaffTrialReview,runStaffTrialReview,makeNotice,makeKey,emptyState,encryptState,decryptState,TRIAL_DAYS};
if(require.main===module)main().catch(error=>{console.error('Staff Trial review failed: '+String(error.message));process.exitCode=1;});
