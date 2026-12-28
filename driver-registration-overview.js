'use strict';
// A single private fixed Discord message, independently refreshed by the
// existing Discord-only registration audit. No person/role writes.
const TITLE='👑 Kings Driver Registration & Verification';
const DESCRIPTION='Private Driver Leadership overview. Discord Kings Driver roles and the protected Kings register are the only membership sources. Trials are excluded from active Driver registration; historical status is aggregate only.';
const FOOTER='Kings Logistics • Driver Leadership • Advisory only';
const FIELDS=['Driver Registration','HR Registration Review','Driver Identity Register','Last Registration Check'];
const QUEUE='👑 **Kings Driver Registration Queue | Summary**';
const AUDIT='👑 **Kings Driver Register Audit | Summary**';
const ID=/^[1-9]\d{16,19}$/;
const API='https://discord.com/api/v10';
const int=n=>Number.isSafeInteger(n)&&n>=0;
// No identities, dates, source-message links or claims of a confirmed
// departure/rejoin. All four categories must reconcile with the same current
// registration count before displaying them.
function membershipStatus(m,c){
  if(!m)return 'Membership status: Unavailable — no complete register/roster comparison.';
  const fields=['totalRecords','currentDrivers','activeRegistered','missingActive',
    'withoutDriverRole','stillOnGuild','notOnGuild','currentTrialOnly','registeredTrialOnly',
    'unregisteredTrialOnly','stillOnGuildWithoutDriverOrTrial'];
  if(fields.some(k=>!int(m[k]))||m.currentDrivers!==c.currentDrivers||
    m.activeRegistered!==c.registered||m.missingActive!==c.missingRecords||
    m.activeRegistered+m.withoutDriverRole!==m.totalRecords||
    m.stillOnGuild+m.notOnGuild!==m.withoutDriverRole||
    m.registeredTrialOnly+m.stillOnGuildWithoutDriverOrTrial!==m.stillOnGuild||
    m.registeredTrialOnly+m.unregisteredTrialOnly!==m.currentTrialOnly)
    throw Error('Invalid private membership comparison counts.');
  return 'Stored original records: **'+m.totalRecords+'** • Active Drivers **'+m.activeRegistered+'**'+
    '\nWithout current Driver role: **'+m.withoutDriverRole+'** (Trial **'+m.registeredTrialOnly+
    '** • On Discord, no Driver/Trial **'+m.stillOnGuildWithoutDriverOrTrial+
    '** • Not in Discord roster **'+m.notOnGuild+'**).'+
    '\nCurrent status only — no confirmed departure date or return decision. Keep original records.';
}
function buildRegistrationEmbed(result,previous=null,now=new Date()){
  if(!Number.isFinite(now.getTime())||!['audit','audit-driver-only','audit-diagnostics'].includes(result?.type))
    throw Error('Invalid registration overview input.');
  const c=result.counts||{};
  const diagnostic=result.type==='audit-diagnostics';
  if(!diagnostic&&(![c.currentDrivers,c.registered,c.missingRecords].every(int)||
      c.currentDrivers===0||c.registered+c.missingRecords!==c.currentDrivers))
    throw Error('Invalid registration overview counts.');
  return {title:TITLE,color:0x182DFF,
    description:DESCRIPTION,
    fields:[
      {name:'Driver Registration',value:diagnostic?'**Unavailable — register requires correction.** Invalid entries: **'+c.invalidMessages+'**':
        'Active Kings Drivers: **'+c.currentDrivers+'**\nRegistered: **'+c.registered+'/'+c.currentDrivers+'**\nMissing registrations: **'+c.missingRecords+'**\nCoverage: **'+(c.missingRecords===0?'COMPLETE':'REVIEW REQUIRED')+'**',inline:false},
      {name:'HR Registration Review',value:diagnostic?'Unavailable — correct the private register first.':
        'Missing-register cases requiring human HR/Management review: **'+c.missingRecords+'**\nA Driver role does not prove first admission or returner approval.',inline:false},
      {name:'Driver Identity Register',value:(diagnostic?'Membership status: Unavailable — correct the private register first.':membershipStatus(result.membership,c))+
        '\nOriginal joining date: Management-approved private register. No automatic personnel or role changes.',inline:false},
      {name:'Last Registration Check',value:now.toISOString(),inline:false}
    ],footer:{text:FOOTER}};
}
// Canonical Driver Dashboard consumes only the partition stored alongside the
// existing encrypted Driver Management observation. The active count is from
// that same observation; no old/stale or unrelated role totals are combined.
function consolidatedRegistration(comparison,view){
  if(!view||comparison?.version!==1||comparison.source!=='discord-private-register-comparison'||
     Date.parse(comparison.observedAt||'')!==view.at)return null;
  const m=comparison.counts;
  if(!m||m.currentTrialOnly!==view.trials)return null;
  const c={currentDrivers:view.drivers,registered:view.registered,missingRecords:view.missing};
  try{
    if(![c.currentDrivers,c.registered,c.missingRecords].every(int)||c.registered+c.missingRecords!==c.currentDrivers)return null;
    const historical=membershipStatus(m,c);
    return 'Missing registrations **'+c.missingRecords+'** · '+(c.missingRecords?'Review required':'Complete')+'\n'+
      historical+'\nOriginal joining date: Management-approved private register. No automatic personnel or role changes.\n'+
      'Registration check <t:'+Math.floor(view.at/1000)+':R>.';
  }catch{return null;}
}
// Classification is identity and structure only, never permission to delete.
// An exact result and canonical replacement are separately required.
function isRegistrationOverviewCandidate(message,bot,channel){
  const e=message?.embeds?.[0];
  return ID.test(String(message?.id||''))&&message?.channel_id===channel&&message?.author?.id===bot&&!message.webhook_id&&
    message.embeds?.length===1&&!String(message.content||'').trim()&&!message.attachments?.length&&!message.components?.length&&
    e?.title===TITLE&&e.description===DESCRIPTION&&e.color===0x182dff&&e.footer?.text===FOOTER&&
    e.fields?.length===FIELDS.length&&FIELDS.every((name,i)=>e.fields[i]?.name===name&&typeof e.fields[i].value==='string'&&e.fields[i].value.trim()&&e.fields[i].inline!==true)&&
    Number.isFinite(Date.parse(e.fields[3].value));
}
function isLegacy(m){return [QUEUE,AUDIT].includes(String(m.content||'').split('\n')[0]);}
function isOverview(m){return Array.isArray(m.embeds)&&m.embeds.some(e=>e.title===TITLE);}
async function publishRegistrationOverview({token,channelId,result,transport=fetch,now=new Date()}){
  if(!token||!ID.test(String(channelId)))throw Error('Invalid private registration destination.');
  const headers={Authorization:'Bot '+token,'Content-Type':'application/json','User-Agent':'Kings Driver Register Overview/1.0'};
  async function request(path,method='GET',body){
    const response=await transport(API+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!response?.ok)throw Error('Driver registration overview Discord HTTP '+response?.status+' ('+method+').');
    if(method==='DELETE')return null;
    try{return await response.json();}catch{throw Error('Invalid registration overview Discord response.');}
  }
  const bot=await request('/users/@me');
  if(!ID.test(String(bot?.id)))throw Error('Cannot verify registration overview bot identity.');
  const owned=m=>m?.author?.id===bot.id&&!m.webhook_id;
  const route='/channels/'+channelId+'/messages';
  let before=null,complete=false;
  const history=[],seen=new Set();
  for(let i=0;i<10;i++){
    const q=new URLSearchParams({limit:'100'});if(before)q.set('before',before);
    const page=await request(route+'?'+q);
    if(!Array.isArray(page)||page.length>100)throw Error('Invalid registration overview message history.');
    let min=before;
    for(const m of page){
      if(!ID.test(String(m?.id))||seen.has(m.id)||(before&&BigInt(m.id)>=BigInt(before)))
        throw Error('Incomplete registration overview message history.');
      seen.add(m.id);history.push(m);
      if(!min||BigInt(m.id)<BigInt(min))min=m.id;
    }
    if(page.length<100){complete=true;break;}
    before=min;
  }
  if(!complete)throw Error('Registration overview history exceeds safe limit; no publication.');
  const matches=history.filter(m=>owned(m)&&isOverview(m));
  if(matches.length>1)throw Error('Multiple registration overview embeds; manual review required.');
  const legacy=history.filter(m=>owned(m)&&isLegacy(m));
  const target=matches[0]||legacy.find(m=>String(m.content).startsWith(QUEUE))||legacy[0];
  const embed=buildRegistrationEmbed(result,matches[0],now);
  // Reuse a known bot-owned legacy message in place, clearing text and
  // suppressed-embed flags. Only create if exhaustive history proves absence.
  const body={content:'',embeds:[embed],flags:0,allowed_mentions:{parse:[]}};
  const written=await request(target?route+'/'+target.id:route,target?'PATCH':'POST',body);
  const id=written?.id;
  if(!ID.test(String(id))||(target&&id!==target.id))throw Error('Registration overview write not confirmed.');
  const stored=await request(route+'/'+id);
  const actual=stored?.embeds?.[0];
  if(stored?.id!==id||!owned(stored)||stored.content!==''||stored.embeds.length!==1||
    actual?.title!==embed.title||actual?.description!==embed.description||actual?.color!==embed.color||
    actual?.footer?.text!==embed.footer.text||actual?.fields?.length!==embed.fields.length||
    !embed.fields.every((f,i)=>actual.fields[i]?.name===f.name&&actual.fields[i]?.value===f.value&&Boolean(actual.fields[i]?.inline)===Boolean(f.inline)))
    throw Error('Registration overview stored message did not match; old summaries retained.');
  let removed=0;
  for(const old of legacy.filter(m=>m.id!==id)){
    const current=await request(route+'/'+old.id);
    if(current?.id!==old.id||!owned(current)||!isLegacy(current))throw Error('Legacy registration summary identity changed; refusing deletion.');
    await request(route+'/'+old.id,'DELETE');removed++;
  }
  return {messageId:id,removed,deliveryVerified:true};
}
const DRIVER_LEADERSHIP='1551675577226887229';
const CANONICAL_TITLE='🚛 Kings Driver Leadership Dashboard';
function matchesRegistrationEmbed(actual,wanted){
  return actual?.title===wanted.title&&actual?.description===wanted.description&&actual?.color===wanted.color&&
    actual?.footer?.text===wanted.footer.text&&actual?.fields?.length===wanted.fields.length&&
    wanted.fields.every((f,i)=>actual.fields[i]?.name===f.name&&actual.fields[i]?.value===f.value&&Boolean(actual.fields[i].inline)===Boolean(f.inline));
}
function canonicalRegistrationMatches(message,canonicalId,bot,result,now){
  const e=message?.embeds?.[0];
  if(message?.id!==canonicalId||message.channel_id!==DRIVER_LEADERSHIP||message.author?.id!==bot||message.webhook_id||
    message.embeds?.length!==1||e?.title!==CANONICAL_TITLE||e.color!==0x182dff||e.footer?.text!==FOOTER||
    !Array.isArray(e.fields)||new Set(e.fields.map(f=>f.name)).size!==e.fields.length||
    result?.type!=='audit-driver-only'||!result.membership)return false;
  const stamp=Date.parse(e.timestamp||'');
  const current=e.fields.find(f=>f.name==='🔵 Current Drivers')?.value;
  const match=typeof current==='string'&&current.match(/^Discord Kings Drivers \*\*(\d+)\*\* • Trials \*\*(\d+)\*\* • Original records \*\*(\d+)\/(\d+)\*\*\nSource <t:(\d+):R>\.$/);
  const c=result.counts||{},m=result.membership;
  if(!match||!Number.isFinite(stamp)||stamp>now||now-stamp>3*3600000||
    Number(match[1])!==c.currentDrivers||Number(match[2])!==m.currentTrialOnly||
    Number(match[3])!==c.registered||Number(match[4])!==c.currentDrivers||
    c.currentDrivers-c.registered!==c.missingRecords)return false;
  const at=Number(match[5])*1000;
  if(!Number.isSafeInteger(at)||at<=0||at>stamp||now-at>3*3600000)return false;
  const expected=consolidatedRegistration({version:1,source:'discord-private-register-comparison',observedAt:new Date(at).toISOString(),counts:m},
    {drivers:c.currentDrivers,trials:m.currentTrialOnly,registered:c.registered,missing:c.missingRecords,at});
  return Boolean(expected&&e.fields.find(f=>f.name==='🎯 Register Review')?.value===expected);
}
// CEO-authorized retirement only after the current independent registration
// audit and the existing, exact canonical dashboard agree. This producer never
// recreates a secondary overview; diagnostics and original register are separate.
async function retireRegistrationOverview({token,channelId,result,canonicalId,transport=fetch,now=Date.now()}){
  if(!token||channelId!==DRIVER_LEADERSHIP||!ID.test(String(canonicalId))||!Number.isFinite(now))
    throw Error('Registration consolidation destination or pointer unverified.');
  if(result?.type!=='audit-driver-only'||!result.membership)return {status:'deferred-unverified-source',removed:0};
  const headers={Authorization:'Bot '+token,Accept:'application/json','User-Agent':'Kings Driver Register Consolidation/1.0'};
  async function request(route,method='GET'){
    const response=await transport(API+route,{method,headers,signal:AbortSignal.timeout(15000),redirect:'error'});
    let body=null;try{body=await response.json();}catch{}
    return {status:response.status,body};
  }
  const who=await request('/users/@me'),bot=who.body?.id;
  if(who.status!==200||!ID.test(String(bot)))throw Error('Registration consolidation bot identity unverified.');
  const route='/channels/'+channelId+'/messages',byId=id=>route+'/'+id;
  async function canonicalVerified(){
    const r=await request(byId(canonicalId));
    return r.status===200&&canonicalRegistrationMatches(r.body,canonicalId,bot,result,now);
  }
  if(!await canonicalVerified())return {status:'deferred-canonical-readback',removed:0};
  const seen=new Set(),candidates=[];let before=null,complete=false;
  for(let page=0;page<3;page++){
    const r=await request(route+'?limit=100'+(before?'&before='+before:''));
    if(r.status!==200||!Array.isArray(r.body)||r.body.length>100)throw Error('Registration consolidation history unverified.');
    for(const m of r.body){
      if(!ID.test(String(m?.id))||m.channel_id!==channelId||!ID.test(String(m.author?.id))||seen.has(m.id)||
        (before!==null&&BigInt(m.id)>=BigInt(before)))throw Error('Registration consolidation history identity unverified.');
      seen.add(m.id);before=m.id;
      if(m.embeds?.some(e=>e?.title===TITLE))candidates.push(m);
    }
    if(r.body.length<100){complete=true;break;}
  }
  if(!complete||!seen.has(canonicalId)||candidates.length>1)return {status:'deferred-history-or-identity',removed:0};
  if(!candidates.length)return {status:'already-absent',removed:0};
  const old=candidates[0],id=old.id;
  const exact=m=>{
    if(id===canonicalId||m?.id!==id||!isRegistrationOverviewCandidate(m,bot,channelId))return false;
    const at=new Date(m.embeds[0].fields[3].value);
    if(!Number.isFinite(at.getTime())||at.getTime()>now)return false;
    try{return matchesRegistrationEmbed(m.embeds[0],buildRegistrationEmbed(result,null,at));}catch{return false;}
  };
  if(!exact(old))return {status:'deferred-old-content-mismatch',removed:0};
  // Re-read both messages before the sole destructive action. Refuse on drift,
  // attachments, other author, ambiguity or a mismatch with the live audit.
  const reread=await request(byId(id));
  if(reread.status!==200||!exact(reread.body)||!await canonicalVerified())
    return {status:'deferred-last-identity-check',removed:0};
  try{await request(byId(id),'DELETE');}catch{}
  const gone=await request(byId(id));
  if(gone.status!==404||gone.body?.code!==10008)throw Error('Registration overview retirement not confirmed; no second DELETE.');
  if(!await canonicalVerified())throw Error('Canonical registration readback changed after verified retirement.');
  return {status:'removed',removed:1};
}
module.exports={TITLE,buildRegistrationEmbed,publishRegistrationOverview,consolidatedRegistration,isRegistrationOverviewCandidate,canonicalRegistrationMatches,retireRegistrationOverview};

