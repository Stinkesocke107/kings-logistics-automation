'use strict';
// A single private fixed Discord message, independently refreshed by the
// existing daily register and full VTC audit modes. No person/role writes.
const TITLE='👑 Kings Driver Registration & Verification';
const QUEUE='👑 **Kings Driver Registration Queue | Summary**';
const AUDIT='👑 **Kings Driver Register Audit | Summary**';
const ID=/^[1-9]\d{16,19}$/;
const API='https://discord.com/api/v10';
const VTC_FIELD='TruckersMP Verification';
const int=n=>Number.isSafeInteger(n)&&n>=0;
function validVtc(v,now){
  return v&&typeof v.at==='string'&&Number.isFinite(Date.parse(v.at))&&
    Date.parse(v.at)<=now.getTime()&&[v.total,v.linked,v.missingTmp,v.notOnVtc,v.conflicts].every(int)&&
    v.total>0&&v.linked<=v.total&&v.linked+v.missingTmp+v.notOnVtc+v.conflicts<=v.total;
}
function previousVtc(message,now){
  const field=message?.embeds?.find(e=>e.title===TITLE)?.fields?.find(f=>f.name===VTC_FIELD);
  if(!field)return null;
  const match=String(field.value).match(/^Last checked: (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\nRegistered VTC links: \*\*(\d+)\/(\d+)\*\*\nMissing TMP IDs: \*\*(\d+)\*\* · Not in VTC: \*\*(\d+)\*\* · Conflicts: \*\*(\d+)\*\*/);
  if(!match)return null;
  const [,at,linked,total,missingTmp,notOnVtc,conflicts]=match;
  const v={at,linked:+linked,total:+total,missingTmp:+missingTmp,notOnVtc:+notOnVtc,conflicts:+conflicts};
  return validVtc(v,now)?v:null;
}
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
  if(!diagnostic&&(![c.currentDrivers,c.registered,c.missingRecords,c.platformLinksPresent].every(int)||
      c.currentDrivers===0||c.registered+c.missingRecords!==c.currentDrivers||c.platformLinksPresent>c.registered))
    throw Error('Invalid registration overview counts.');
  let v=previousVtc(previous,now);
  if(result.type==='audit'){
    v={at:now.toISOString(),total:c.currentDrivers,linked:c.linkedVtc,missingTmp:c.missingTmp,
      notOnVtc:c.notOnVtc,conflicts:c.identityConflicts};
    if(!validVtc(v,now))throw Error('Invalid VTC verification counts.');
  }
  let vtc='Unavailable — no full TruckersMP check recorded in this overview.';
  if(v){
    const stale=now.getTime()-Date.parse(v.at)>8*86400000;
    const changed=!diagnostic&&v.total!==c.currentDrivers;
    const status=result.type==='audit'?'Checked in this run (registered IDs against official VTC roster; available exact profile conflicts checked).':
      (stale||changed?'Historical / refresh required. Not a current membership assertion.':'Previous check only; not rechecked in this run.');
    vtc='Last checked: '+v.at+'\nRegistered VTC links: **'+v.linked+'/'+v.total+'**\nMissing TMP IDs: **'+v.missingTmp+'** · Not in VTC: **'+v.notOnVtc+'** · Conflicts: **'+v.conflicts+'**\n'+status;
  }
  return {title:TITLE,color:0x182DFF,
    description:'Private Driver Leadership overview. Active registration uses current Discord Kings Drivers only; Trials and VTC-only accounts are excluded. Historical register status is aggregate only.',
    fields:[
      {name:'Driver Registration',value:diagnostic?'**Unavailable — register requires correction.** Invalid entries: **'+c.invalidMessages+'**':
        'Active Kings Drivers: **'+c.currentDrivers+'**\nRegistered: **'+c.registered+'/'+c.currentDrivers+'**\nMissing registrations: **'+c.missingRecords+'**\nCoverage: **'+(c.missingRecords===0?'COMPLETE':'REVIEW REQUIRED')+'**',inline:false},
      {name:VTC_FIELD,value:vtc,inline:false},
      {name:'HR Registration Review',value:diagnostic?'Unavailable — correct the private register first.':
        'Missing-register cases requiring human HR/Management review: **'+c.missingRecords+'**\nA Driver role does not prove first admission or returner approval.',inline:false},
      {name:'Driver Identity Register',value:(diagnostic?'Platform links: unavailable.':'Records with a platform ID: **'+c.platformLinksPresent+'/'+c.currentDrivers+'**')+
        '\n'+(diagnostic?'Membership status: Unavailable — correct the private register first.':membershipStatus(result.membership,c))+
        '\nOriginal joining date: Management-approved private register. No automatic personnel or role changes.',inline:false},
      {name:'Last Registration Check',value:now.toISOString(),inline:false}
    ],footer:{text:'Kings Logistics • Driver Leadership • Advisory only'}};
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
module.exports={TITLE,buildRegistrationEmbed,publishRegistrationOverview};
