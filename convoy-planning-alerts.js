'use strict';
// Advisory-only Discord notifications. Never modifies a convoy, approval, or forum tag.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {inspectEventLeadershipAccess,eventLeadershipPublicationAllowed}=require('./kings-staff-access-review');
const {matchesCalendarProof,CALENDAR_FILE}=require('./convoy-generation');
const {isDeepStrictEqual}=require('node:util');
const REPORT='output/convoy-planning-limits.json';
const STATE='data/convoy-planning-alert-state.json';
const ID=/^\d{17,22}$/;
const PAGE_SIZE=100;
const MAX_HISTORY_PAGES=50;
class AlertStageError extends Error {
  constructor(stage, reason='UNAVAILABLE'){
    super('Kings Convoy Planning Alerts: '+stage+'_'+reason);
  }
}
async function atStage(stage, operation){
  try{return await operation();}
  catch(error){
    const reason=error instanceof DiscordAlertError ? error.reason : 'UNAVAILABLE';
    throw new AlertStageError(stage,reason);
  }
}
class DiscordAlertError extends Error {
  constructor(reason){super(reason);this.reason=reason;}
}
function keyOf(w){
  const threshold=w.code==='external-month-threshold'||w.code==='partner-month-threshold';
  const stable=threshold?[w.code,w.period,w.threshold]:
    w.code==='departure-under-two-hours'?[w.code,...[w.first,w.second].sort()]:
    [w.code,w.period];
  return crypto.createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0,24);
}
function pending(warnings,state){
  const sent=new Set(Array.isArray(state?.sent)?state.sent:[]);
  return (warnings||[]).map(w=>({key:keyOf(w),warning:w})).filter(x=>{
    if(sent.has(x.key))return false;
    sent.add(x.key);
    return true;
  });
}
// One aggregate private Staff triage reminder per UTC day; the source may
// contain Event names/IDs, but none are interpolated into Discord or logs.
// A review request never grants bookings or edits an existing Convoy.
function sourceTriageNotices(report,at=new Date().toISOString()){
  if(report?.version!==2||report?.mode!=='advisory-only'||
     report?.sourceClaimsOnly!==true||report?.freeSlotsCertified!==false||
     !Array.isArray(report.unknownTypes)||!Array.isArray(report.missingDepartures)||
     !Number.isSafeInteger(report.undatedSourceClaims)||report.undatedSourceClaims<0||
     !/^\d{4}-\d{2}-\d{2}T/.test(at))return [];
  const unknown=report.unknownTypes.length,missing=report.missingDepartures.length;
  const undated=report.undatedSourceClaims;
  if(unknown===0&&missing===0&&undated===0)return [];
  return [{
    code:'event-source-triage',period:at.slice(0,10),
    unknownTypes:unknown,missingDepartures:missing,undatedSourceClaims:undated
  }];
}
// Refuse malformed/unknown advisory codes instead of sending arbitrary report text.
function validPlanningWarning(w){
  if(!w||typeof w.code!=='string'||typeof w.period!=='string')return false;
  const month=/^\d{4}-(0[1-9]|1[0-2])$/.test(w.period);
  const day=/^\d{4}-\d{2}-\d{2}$/.test(w.period)&&
    Number.isFinite(Date.parse(w.period+'T00:00:00Z'))&&
    new Date(Date.parse(w.period+'T00:00:00Z')).toISOString().slice(0,10)===w.period;
  const count=Number.isSafeInteger(w.count)&&w.count>=0;
  if(/^(partner|external)-month-threshold$/.test(w.code))
    return month&&count&&[20,25,30].includes(w.threshold)&&w.count>=w.threshold;
  if(/^(partner|external)-month-over-limit$/.test(w.code))
    return month&&count&&w.count>30&&w.limit===30;
  if(w.code==='total-day-threshold'||w.code==='total-day-over-limit')
    return day&&count&&w.limit===3&&w.count>=(w.code==='total-day-over-limit'?4:3);
  if(w.code==='duplicate-source-claim'||w.code==='unidentified-source-claim')
    return day&&count&&w.count>0;
  if(w.code==='departure-under-two-hours'){
    const identity=x=>typeof x==='string'&&/^(event|thread):[A-Za-z0-9._:-]{1,120}$/.test(x);
    return day&&identity(w.first)&&identity(w.second)&&w.first!==w.second&&
      Number.isSafeInteger(w.minutesApart)&&w.minutesApart>=0&&w.minutesApart<120;
  }
  return false;
}
function assertAdvisoryReport(source){
  if(source?.version!==2||source.mode!=='advisory-only'||source.sourceClaimsOnly!==true||
     source.freeSlotsCertified!==false||source.historicalApprovalsVerified!==false||
     source.includesUnclassified!==true||!Array.isArray(source.warnings)||
     !source.warnings.every(validPlanningWarning)||!Array.isArray(source.unknownTypes)||
     !Array.isArray(source.missingDepartures)||!Number.isSafeInteger(source.undatedSourceClaims)||
     source.undatedSourceClaims<0)throw Error('Invalid advisory report');
  return source;
}
// The Calendar and Overview independently reconcile the combined Center +
 // frozen Legacy planning source. Keep Center-only missing-info triage, but
 // never route a capacity advisory from a different or stale generation.
function planningGeneration(report,overview,calendar,now=Date.now()){
  assertAdvisoryReport(report);
  if(!matchesCalendarProof(calendar,overview,now)||
    !isDeepStrictEqual(report,overview.planning))
    throw Error('Planning generation unverified');
  const combined=assertAdvisoryReport(overview.displayPlanning);
  const at=overview.generatedAt;
  const activeWarnings=combined.warnings.filter(w=>w.period.slice(0,7)>=at.slice(0,7));
  return [...activeWarnings,...sourceTriageNotices(report,at)];
}
function describe(w){
  if(w.code==='unidentified-source-claim')
    return 'Convoy planning sources have **'+w.count+
      '** original source claim(s) without a verifiable Event, Forum or Legacy ID for '+
      w.period+' (UTC). These claims are not counted as distinct Convoys.'+
      ' Event Staff must reconcile original records; no capacity is certified or released.';
  if(w.code==='duplicate-source-claim')
    return 'Convoy planning sources have **'+w.count+
      '** duplicate source claim(s) for '+w.period+
      ' (UTC). Original Event/Forum records need Staff reconciliation.'+
      ' No duplicate claim is a confirmed extra Event; no capacity is released.';
  if(w.code==='event-source-triage'){
    return 'Convoy Center requires Staff source review: **'+w.unknownTypes+
      '** unclassified Event type(s) and **'+w.missingDepartures+
      '** missing verified UTC departure(s), and **'+w.undatedSourceClaims+
      '** original source claim(s) without a valid planning date. Review in <#1550619824005062697>.'+
      ' This is not an Event approval, capacity release or booking.';
  }
  if(w.code==='external-month-threshold'||w.code==='partner-month-threshold'){
    const type=w.code.startsWith('partner')?'Partner':'External';
    return type+' Convoy source claims: '+w.count+'/30 in '+w.period+
      ' (review threshold '+w.threshold+'/30; '+({20:'first warning',25:'increased warning',30:'monthly maximum reached'}[w.threshold]||'Staff review')+'; not automatic approval).';
  }
  if(w.code==='external-month-over-limit'||w.code==='partner-month-over-limit'){
    const type=w.code.startsWith('partner')?'Partner':'External';
    return type+' Convoy source claims exceed the 30/month planning limit: '+
      w.count+'/30 in '+w.period+'. Staff review required; no existing approval is displaced.';
  }
  if(w.code==='total-day-threshold')return 'Combined Kings + Partner + External + unclassified Convoy source claims: '+
    w.count+'/3 on '+w.period+' (UTC). The daily planning threshold is reached; review any further request BEFORE approval. Source claims are not certified bookings.';
  if(w.code==='total-day-over-limit')return 'Combined Kings + Partner + External + unclassified Convoy source claims: '+
    w.count+'/3 on '+w.period+' (UTC); Staff review required, no automatic refusal or reschedule.';
  if(w.code==='departure-under-two-hours')return 'Departure spacing review ('+w.period+' UTC): '+w.first+' and '+w.second+
    ' are '+w.minutesApart+' minutes apart (under 120 minutes is WARNING ONLY, not automatic refusal).';
  return 'Planning advisory: '+w.code;
}
// Only the authenticated bot's own notices count as delivered. A human
// or webhook may copy a marker but must never suppress a genuine reminder.
function matchedKeys(history,botId){
  const keys=[];
  for(const message of history){
    if(String(message?.author?.id||'')!==String(botId) ||
       message?.author?.bot!==true || message?.webhook_id)continue;
    const match=String(message.content||'').match(/(?:^|\n)Convoy Alert Key: ([a-f0-9]{24})$/);
    if(match)keys.push(match[1]);
  }
  return keys;
}
// This helper still rejects a full single page as proof of complete history.
function botOwnedAlertKeys(history,botId){
  if(!Array.isArray(history)||history.length>=PAGE_SIZE||!ID.test(String(botId||'')))
    throw Error('Convoy alert history incomplete');
  return new Set(matchedKeys(history,botId));
}
// Scan backwards until Discord returns a final short page, or all pending
// keys have been positively recovered. Never infer absence from a full
// page, a repeated cursor, a malformed response, or a bounded-out scan.
async function scanAlertHistory(call,channelId,botId,notices,{maxPages=MAX_HISTORY_PAGES,completeAudit=false}={}){
  if(!ID.test(String(channelId||''))||!ID.test(String(botId||''))||
     !Number.isSafeInteger(maxPages)||maxPages<1)throw Error('Convoy alert history incomplete');
  const wanted=new Set(notices.map(n=>n.key));
  const recovered=new Set(),counts=new Map();
  let before=null;
  for(let page=0;page<maxPages;page++){
    const recent=await call('/channels/'+channelId+'/messages?limit='+PAGE_SIZE+
      (before?'&before='+before:''));
    if(!Array.isArray(recent)||recent.length>PAGE_SIZE)throw Error('Convoy alert history incomplete');
    const ids=new Set();
    let oldest=null;
    for(const message of recent){
      const id=String(message?.id||'');
      if(!ID.test(id)||String(message?.channel_id||'')!==String(channelId)||
         ids.has(id)||(before&&BigInt(id)>=BigInt(before)))
        throw Error('Convoy alert history cursor invalid');
      ids.add(id);
      if(oldest===null||BigInt(id)<BigInt(oldest))oldest=id;
    }
    for(const key of matchedKeys(recent,botId))if(wanted.has(key)){
      recovered.add(key);counts.set(key,(counts.get(key)||0)+1);
    }
    if(completeAudit&&recent.length<PAGE_SIZE)return {recovered,duplicateKeys:[...counts.values()].filter(n=>n>1).length};
    if(!completeAudit&&(recovered.size===wanted.size||recent.length<PAGE_SIZE))return recovered;
    before=oldest;
  }
  throw Error('Convoy alert history incomplete');
}
// Discord may return an empty history when READ_MESSAGE_HISTORY is absent.
// Establish that absence can really be observed, and reject a public
// destination. Full Staff role-assignment auditing is a separate concern.
function assertHistoryAccess(channel,guildId,botId,member,roles){
  const view=1n<<10n,send=1n<<11n,history=1n<<16n,admin=1n<<3n;
  const bits=value=>{
    if(typeof value!=='string'||!/^\d+$/.test(value))throw Error('Invalid permission bits');
    return BigInt(value);
  };
  if(String(member?.user?.id||'')!==String(botId)||!Array.isArray(member.roles)||
     !Array.isArray(roles)||!Array.isArray(channel?.permission_overwrites))
    throw Error('Channel history access unverified');
  const roleMap=new Map();
  for(const role of roles){
    if(!ID.test(String(role?.id||''))||roleMap.has(String(role.id)))
      throw Error('Invalid guild roles');
    roleMap.set(String(role.id),bits(role.permissions));
  }
  if(!roleMap.has(guildId)||(roleMap.get(guildId)&admin)!==0n)
    throw Error('Private destination unverified');
  const botRoles=new Set(member.roles.map(String));
  let base=roleMap.get(guildId);
  for(const id of botRoles){
    if(!roleMap.has(id))throw Error('Unknown bot role');
    base|=roleMap.get(id);
  }
  const overwrites=new Map();
  for(const item of channel.permission_overwrites){
    const id=String(item?.id||''),type=item?.type,key=type+':'+id;
    if(!ID.test(id)||![0,1].includes(type)||overwrites.has(key)||
       (type===0&&!roleMap.has(id)))throw Error('Invalid channel overwrite');
    const allow=bits(item.allow),deny=bits(item.deny);
    if((allow&deny)!==0n)throw Error('Conflicting channel overwrite');
    overwrites.set(key,{allow,deny});
  }
  const everyone=overwrites.get('0:'+guildId);
  if(!everyone||(everyone.deny&view)===0n||(everyone.allow&view)!==0n)
    throw Error('Private destination unverified');
  if((base&admin)!==0n)return true;
  const apply=(value,item)=>item?(value&~item.deny)|item.allow:value;
  let effective=apply(base,everyone),allow=0n,deny=0n;
  for(const id of botRoles){
    const item=overwrites.get('0:'+id);
    if(item){allow|=item.allow;deny|=item.deny;}
  }
  effective=apply((effective&~deny)|allow,overwrites.get('1:'+botId));
  const required=view|send|history;
  if((effective&required)!==required)throw Error('Channel history access unverified');
  return true;
}
function validAlertDelivery(message, {id, botId, channelId, content}) {
  return /^\d{17,22}$/.test(String(id || '')) &&
    String(message?.id || '') === String(id) &&
    String(message?.channel_id || '') === String(channelId) &&
    String(message?.author?.id || '') === String(botId) &&
    message?.author?.bot === true && !message?.webhook_id &&
    message?.content === content;
}

async function main(){
  const report=await atStage('REPORT',()=>{
    const source=JSON.parse(fs.readFileSync(REPORT,'utf8'));
    return assertAdvisoryReport(source);
  });
  const existing=await atStage('STATE_READ',()=>{
    const state=fs.existsSync(STATE)?JSON.parse(fs.readFileSync(STATE,'utf8')):{version:1,sent:[]};
    if(state.version!==1||!Array.isArray(state.sent)||
       state.sent.some(key=>typeof key!=='string'||!/^[a-f0-9]{24}$/.test(key)))
      throw Error('Invalid alert state');
    return state;
  });
  const auditOnly=process.env.CONVOY_ALERT_AUDIT_ONLY==='true';
  const current=await atStage('SHARED_GENERATION',()=>planningGeneration(report,
    JSON.parse(fs.readFileSync('output/convoy-overview.json','utf8')),
    JSON.parse(fs.readFileSync(CALENDAR_FILE,'utf8'))));
  const notices=pending(current,existing);
  if(!notices.length&&!auditOnly){console.log('No new convoy planning warnings.');return;}
  if(process.env.CONVOY_DRY_RUN==='true'&&!auditOnly){
    // PUBLIC Actions logs: never print Staff/Event names, event IDs, links
    // or routes when running a restricted dry-run.
    console.log('Read-only Kings capacity planning advisories: '+notices.length+
      ' new warning(s); private event details withheld.');
    return;
  }
  const token=process.env.DISCORD_BOT_TOKEN;
  const guild=process.env.DISCORD_GUILD_ID;
  if(!token||!ID.test(String(guild||'')))throw new AlertStageError('CONFIG');
  async function call(uri,options={}){
    if(auditOnly&&options.method&&options.method!=='GET')throw Error('Read-only audit write blocked');
    const res=await fetch('https://discord.com/api/v10'+uri,{
      ...options,redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Bot '+token,'Content-Type':'application/json',
        'User-Agent':'Kings Convoy Planning Alerts/1.0'}
    });
    // Raw Discord response bodies may contain private source records.
    if(!res?.ok){
      // Only fixed status categories are safe in public logs.
      const reason=[401,403,404,429].includes(res?.status)?'HTTP_'+res.status:'HTTP_UNAVAILABLE';
      throw new DiscordAlertError(reason);
    }
    if(res.status===204)return null;
    try{return await res.json();}
    catch{throw Error('Discord Convoy alert response invalid');}
  }
  let channel=process.env.DISCORD_EVENT_LEADERSHIP_CHANNEL_ID;
  if(!channel){
    channel=await atStage('CHANNEL_RESOLVE',async()=>{
      const channels=await call('/guilds/'+guild+'/channels');
      if(!Array.isArray(channels))throw Error('Invalid channel list');
      const matches=channels.filter(c=>c.type===0 &&
        String(c.name||'').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-')
          .replace(/^-+|-+$/g,'')==='event-leadership');
      if(matches.length!==1)throw Error('Cannot uniquely resolve event-leadership channel');
      return matches[0].id;
    });
  }
  // Check the actual destination and authenticated bot before accepting
  // stored markers, posting, or declaring a publication recovered.
  if(!ID.test(String(channel||'')))throw new AlertStageError('CONFIG');
  const bot=await atStage('BOT_IDENTITY',async()=>{
    const result=await call('/users/@me');
    if(!ID.test(String(result?.id||''))||result.bot!==true)throw Error('Unverified bot');
    return result;
  });
  const destination=await atStage('DESTINATION',async()=>{
    const destination=await call('/channels/'+channel);
    if(String(destination?.id||'')!==String(channel) ||
       String(destination?.guild_id||'')!==String(guild) ||
       destination.type!==0)
      throw Error('Convoy alert destination unverified');
    return destination;
  });
  await atStage('HISTORY_ACCESS',async()=>{
    const [member,roles]=await Promise.all([
      call('/guilds/'+guild+'/members/'+bot.id),call('/guilds/'+guild+'/roles')
    ]);
    assertHistoryAccess(destination,guild,bot.id,member,roles);
  });

  // Evaluate the same current scoped Staff access policy in BOTH modes.
  // Read-only audit may diagnose mismatches without writing new notices.
  const access=await inspectEventLeadershipAccess({get:call,guildId:guild,botId:bot.id,channelId:channel});
  const accessStatus=['review','matches-observed-policy'].includes(access.status)?access.status:'unavailable';
  if(auditOnly){
    const fields=['departmentRoleCount','unexpectedHumanViewers','unexpectedBotViewers','explicitOtherGrants','eligibleWithoutAccess','adminBypassHuman'];
    console.log('CONVOY_ALERT_ROLE_ACCESS: '+accessStatus+'; '+fields.map(k=>k+'='+
      (Number.isSafeInteger(access[k])?access[k]:'unavailable')).join('; '));
    // Read every page to prove whether matching current keys occur twice.
    // Never post synthetic warnings or save keys in this explicitly read-only run.
    const all=pending(current,{sent:[]});
    const saved=new Set(existing.sent);
    const wanted=[...new Set([...all.map(n=>n.key),...saved])].map(key=>({key}));
    const result=await atStage('AUDIT_HISTORY',()=>scanAlertHistory(call,channel,bot.id,wanted,{completeAudit:true}));
    const persistedCurrent=all.filter(n=>saved.has(n.key)).length;
    const persistedReadback=all.filter(n=>saved.has(n.key)&&result.recovered.has(n.key)).length;
    const pendingUnsent=all.filter(n=>!saved.has(n.key)&&!result.recovered.has(n.key)).length;
    const recoverable=all.filter(n=>!saved.has(n.key)&&result.recovered.has(n.key)).length;
    console.log('CONVOY_ALERT_READONLY_AUDIT: current='+all.length+'; persisted='+persistedCurrent+
      '; persistedReadback='+persistedReadback+'; ledgerKeys='+saved.size+
      '; ledgerReadback='+[...saved].filter(k=>result.recovered.has(k)).length+'; duplicateKeys='+result.duplicateKeys+
      '; pendingUnsent='+pendingUnsent+'; recoverable='+recoverable+
      '; no Discord or Git writes; no artificial alerts.');
    return;
  }
  await reconcileAuthorizedNotices(access,call,channel,bot,notices,existing,state=>{
      fs.mkdirSync(path.dirname(STATE),{recursive:true});
      const temp=STATE+'.tmp';
      fs.writeFileSync(temp,JSON.stringify(state,null,2)+'\n');
      fs.renameSync(temp,STATE);
  });
  console.log('Reconciled '+notices.length+' private Convoy planning advisory notices.');
}
async function reconcileAuthorizedNotices(access,...args){
  if(!eventLeadershipPublicationAllowed(access))
    throw new AlertStageError('ROLE_ACCESS',access?.status==='review'?'REVIEW_REQUIRED':'UNAVAILABLE');
  return reconcileNotices(...args);
}
async function reconcileNotices(call,channel,bot,notices,existing,saveState){
  // Discord is the recovery ledger if Git persistence fails AFTER posting.
  // Ignore copied human/webhook keys; prove absence across pagination.
  const posted=await atStage('HISTORY',()=>scanAlertHistory(call,channel,bot.id,notices));
  const state={version:1,sent:[...new Set(existing.sent)]};
  for(const notice of notices){
    if(posted.has(notice.key)){
      console.log('Recovered previously posted alert (private content withheld).');
    }else{
      const content='⚠️ **Kings Convoy Planning Advisory**\n'+
        describe(notice.warning)+
        '\nReview in Convoy Center. No convoy status has been changed.\nConvoy Alert Key: '+
        notice.key;
      const messageId=await atStage('DELIVERY',async()=>{
        const acknowledgment=await call('/channels/'+channel+'/messages',{
          method:'POST',body:JSON.stringify({content,allowed_mentions:{parse:[]}})
        });
        const id=String(acknowledgment?.id||'');
        if(!ID.test(id))throw Error('Convoy alert Discord acknowledgment unverified');
        return id;
      });
      await atStage('READBACK',async()=>{
        const saved=await call('/channels/'+channel+'/messages/'+messageId);
        if(!validAlertDelivery(saved,{
          id:messageId,botId:bot.id,channelId:channel,content
        }))throw Error('Convoy alert stored Discord readback failed');
      });
      posted.add(notice.key);
    }
    state.sent.push(notice.key);
    // Persist only after a genuine stored bot-owned message or a safe
    // read-only recovery. The workflow will commit the file afterward.
    await atStage('STATE_WRITE',()=>saveState(state));
  }
  return state;
}
if(require.main===module)main().catch(error=>{
  // Only internally generated stage/status codes; no raw source or HTTP data.
  console.error(error instanceof AlertStageError?error.message:
    'Kings Convoy Planning Alerts: UNEXPECTED_UNAVAILABLE');
  process.exitCode=1;
});
module.exports={keyOf,pending,describe,sourceTriageNotices,validPlanningWarning,assertAdvisoryReport,planningGeneration,reconcileNotices,reconcileAuthorizedNotices,
  botOwnedAlertKeys,scanAlertHistory,assertHistoryAccess,validAlertDelivery,atStage};
