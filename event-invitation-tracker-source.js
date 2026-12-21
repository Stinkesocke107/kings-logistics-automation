'use strict';
// Kings #15: READ-ONLY inventory of the EXISTING private Event Invitation
// Tracker forum. One convoy thread; one invited VTC per human reply.
// NEVER sends invitations, approves events, books slots or mutates Discord.
// Public GitHub logs and JSON may only receive the allowlisted aggregate.
const GUILD='1114967437788577792';
const FORUM='1457797580703531143';
const API='https://discord.com/api/v10';
const MODES=Object.freeze(['Invites Ongoing','Invites Done','Convoy Completed']);
const GUIDE_TAG='Event Team Guide';
// Discord Forum tags can store emoji in emoji_name separately OR as a visible
// prefix of name (e.g. "✅ Invites Done"). Strip only leading non-ASCII letters
// and whitespace; the remaining label must exactly equal the approved text.
// Never fuzzy-match a custom label or an arbitrary suffix.
function canonicalTagName(name){
  return typeof name==='string'
    ?name.replace(/^[^A-Za-z]+/u,'').trim():null;
}
function guideOnlyThread(thread,guideTagIds){
  return Array.isArray(thread?.applied_tags)&&
    thread.applied_tags.length===1&&
    guideTagIds.has(String(thread.applied_tags[0]));
}
const MAX_THREADS=300,MAX_MESSAGES=500,MAX_AGE_MS=36*60*60*1000;
const ID=/^[1-9]\d{15,20}$/;
const FIELD_NAMES=Object.freeze([
  'convoyThreads','invitedVtcs','ongoingThreads','doneThreads',
  'completedThreads','tagIssues','malformedReplies','duplicateVtcReplies',
  'eventLinksRecorded','eventLinksMissing','duplicateConvoyEvents',
  'linkedToCenter','recordedAccepted','recordedDeclined',
  'recordedPending','replyNotRecorded'
]);
const SAFE_SOURCE_REASONS=new Set([
  'ACCESS_DENIED','ACCESS_DENIED_FORUM','ACCESS_DENIED_ACTIVE',
  'ACCESS_DENIED_ARCHIVE','ACCESS_DENIED_MESSAGES',
  'RATE_LIMITED','API_UNAVAILABLE',
  'FORUM_MISMATCH','FORUM_TAGS_MISSING','TAG_MAPPING_INVALID',
  'ACTIVE_THREAD_LIST','ARCHIVE_PAGE_INCOMPLETE',
  'MESSAGE_PAGE_INCOMPLETE','STARTER_NOT_FOUND',
  'SOURCE_INCONSISTENT'
]);
function refuse(reason='SOURCE_INCONSISTENT',httpStatus=null){
  const e=new Error('Kings Invitation Tracker source unavailable');
  e.sourceReason=SAFE_SOURCE_REASONS.has(reason)?reason:'SOURCE_INCONSISTENT';
  if([401,403,404].includes(httpStatus))e.sourceHttpStatus=httpStatus;
  throw e;
}
// An impossible Discord archive date must not advance a completeness
// cursor: JavaScript Date.parse normalizes dates like 30 February.
function archiveCursorInstant(value){
  if(typeof value!=='string')return null;
  const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/i.exec(value);
  if(!m)return null;
  const [,year,month,day,hour,minute,second='00',fraction='',zone]=m;
  const [mo,dd,hh,mm,ss]=[month,day,hour,minute,second].map(Number);
  if(mo<1||mo>12||dd<1||dd>31||hh>23||mm>59||ss>59)return null;
  let offset=0;
  if(zone.toUpperCase()!=='Z'){
    const oh=Number(zone.slice(1,3)),om=Number(zone.slice(4,6));
    if(oh>14||om>59||(oh===14&&om!==0))return null;
    offset=(zone[0]==='-'?-1:1)*(oh*60+om);
  }
  const ms=Date.parse(value);
  if(!Number.isFinite(ms)||ms<=0)return null;
  const civil=year+'-'+month+'-'+day+'T'+hour+':'+minute+':'+second;
  return new Date(ms+offset*60000).toISOString().startsWith(civil)?ms:null;
}
function readEntry(raw){
  if(typeof raw!=='string'||raw.length>1200||raw.includes('\n'))return null;
  // Require the documented one-VTC-per-reply format, including source link
  // and inviter; optional response is a documented value, NOT acceptance proof.
  const match=raw.trim().match(
    /^(.{2,100}?)\s+[—–-]\s+(?:TMP VTC page|TruckersMP VTC(?: (?:page|link))?):\s*(https:\/\/(?:www\.)?truckersmp\.com\/vtc\/([1-9]\d{0,12})(?:-[a-z0-9-]+)?\/?)\s+[—–-]\s+Invited by:\s*(<@!?\d{15,20}>|@[^—–\n]{1,80}?)(?:\s+[—–-]\s+(?:Response|Reply status):\s*(Accepted|Declined|Pending|No Response))?$/i
  );
  if(!match||match[1].trim().startsWith('['))return null;
  return {vtcId:match[3],response:(
    ['accepted','declined','pending'].includes(String(match[5]||'').toLowerCase())
      ?String(match[5]).toLowerCase():'not-recorded')};
}
function eventIdFrom(text){
  if(typeof text!=='string'||text.length>12000)return null;
  const matches=[...text.matchAll(/https:\/\/(?:www\.)?truckersmp\.com\/events\/([1-9]\d{0,12})(?:-[a-z0-9-]+)?(?:\/|\b)/gi)];
  return matches.length===1?matches[0][1]:null;
}
// Optional *human-approved* mapping, supplied only from a private GitHub
// Actions secret: comma-separated Forum TAG IDs in ongoing, done, completed
// order. An invalid mapping is never guessed or silently repaired.
function approvedTags(forum,tagIds=null){
  // Event Team Guide is an auxiliary *guide* tag, not a fourth workflow
  // state. It may coexist with exactly one actual status tag per convoy.
  const guides=forum.available_tags.filter(tag=>
    canonicalTagName(tag.name)===GUIDE_TAG);
  const guideTagIds=new Set(guides.length===1?[String(guides[0].id)]:[]);
  if(tagIds!==null&&tagIds!==undefined&&tagIds!==''){
    if(typeof tagIds!=='string')refuse('TAG_MAPPING_INVALID');
    const ids=tagIds.split(',').map(id=>id.trim());
    if(ids.length!==3||ids.some(id=>!ID.test(id))||
      new Set(ids).size!==3)refuse('TAG_MAPPING_INVALID');
    const available=new Set(forum.available_tags.map(tag=>String(tag.id)));
    if(!ids.every(id=>available.has(id))||
      ids.some(id=>guideTagIds.has(id)))
      return {knownTags:new Map(),guideTagIds,tagSchemaVerified:false};
    return {knownTags:new Map(ids.map((id,index)=>[id,MODES[index]])),
      guideTagIds,tagSchemaVerified:true};
  }
  // User-confirmed Forum labels are exact except for displayed emoji
  // prefixes. Emoji may instead be stored separately in emoji_name.
  // Require exactly one matching tag ID per lifecycle state, never guess
  // aliases or silently trust a duplicated label.
  const named=forum.available_tags.map(tag=>({
    id:String(tag.id),label:canonicalTagName(tag.name)}));
  const tagSchemaVerified=MODES.every(mode=>
    named.filter(tag=>tag.label===mode).length===1)&&
    new Set(named.filter(tag=>MODES.includes(tag.label))
      .map(tag=>tag.id)).size===MODES.length;
  const knownTags=tagSchemaVerified
    ?new Map(named.filter(tag=>MODES.includes(tag.label))
      .map(tag=>[tag.id,tag.label])):new Map();
  return {knownTags,guideTagIds,tagSchemaVerified};
}
function summarizeTracker({forum,threads,messagesByThread,centerReport=null,nowMs=Date.now(),tagIds=null,onPrivateReview=null,onPrivateInventory=null}={}){
  if(!Number.isSafeInteger(nowMs)||nowMs<1||
    forum?.id!==FORUM||forum?.guild_id!==GUILD||Number(forum?.type)!==15||
    !Array.isArray(forum.available_tags)||!Array.isArray(threads)||
    threads.length>MAX_THREADS||!(messagesByThread instanceof Map))refuse();
  const forumTagIds=new Set();
  for(const tag of forum.available_tags){
    if(typeof tag?.id!=='string'||!ID.test(tag.id)||typeof tag?.name!=='string'||forumTagIds.has(tag.id))refuse();
    forumTagIds.add(tag.id);
  }
  // Complete reply inventory remains available when an unapproved tag naming
  // convention differs. No unverified thread lifecycle is inferred.
  const {knownTags,guideTagIds,tagSchemaVerified}=approvedTags(forum,tagIds);
  const centerIds=centerReport?.mode==='READ_ONLY'&&
    Array.isArray(centerReport.threads)
    ?new Set(centerReport.threads.filter(x=>x&&!x.error&&!x.ignored&&
      !x.testThread&&x.eventId).map(x=>String(x.eventId))):new Set();
  const count=Object.fromEntries(FIELD_NAMES.map(k=>[k,0]));
  const seenThreads=new Set(),seenEvents=new Set(),seenMessageIds=new Set(),inventory=[];
  const pointers={eventLinksMissing:[],malformedReplies:[]};
  const remember=(kind,threadId,messageId)=>{
    if(pointers[kind].length<2)pointers[kind].push({threadId:String(threadId),messageId:String(messageId)});
  };
  for(const thread of threads){
    if(!ID.test(String(thread?.id||''))||
      String(thread.parent_id)!==FORUM||
      seenThreads.has(String(thread.id))||
      !Array.isArray(thread.applied_tags))refuse();
    seenThreads.add(String(thread.id));
    if(guideOnlyThread(thread,guideTagIds))continue;
    if(/^\s*\[?test\]?(?:\s|[-_:])/i.test(thread.name||'')||
      /\btemplate\b/i.test(thread.name||''))continue;
    count.convoyThreads++;
    const ids=thread.applied_tags.map(String);
    const tags=ids.map(id=>knownTags.get(id)).filter(Boolean);
    const unrecognized=ids.filter(id=>!knownTags.has(id)&&!guideTagIds.has(id));
    if(tags.length!==1||unrecognized.length>0||
      new Set(ids).size!==ids.length)count.tagIssues++;
    else if(tags[0]==='Invites Ongoing')count.ongoingThreads++;
    else if(tags[0]==='Invites Done')count.doneThreads++;
    else if(tags[0]==='Convoy Completed')count.completedThreads++;
    const messages=messagesByThread.get(String(thread.id));
    if(!Array.isArray(messages)||messages.length>MAX_MESSAGES||!messages.length)refuse();
    const uniqueMessages=new Set();
    let starter=null,oldest=null;
    for(const message of messages){
      if(!ID.test(String(message?.id||''))||
        uniqueMessages.has(String(message.id))||seenMessageIds.has(String(message.id))||
        (message.channel_id!=null&&String(message.channel_id)!==String(thread.id)))refuse();
      uniqueMessages.add(String(message.id));seenMessageIds.add(String(message.id));
      if(String(message.id)===String(thread.id))starter=message;
      if(!oldest||BigInt(message.id)<BigInt(oldest.id))oldest=message;
    }
    // Forum starter MUST be identifiable. Never silently discard a reply
    // by treating the oldest observed invitation as an event starter.
    if(!starter)refuse('STARTER_NOT_FOUND');
    const source=starter;
    const eventId=eventIdFrom(source?.content||'');
    if(eventId){
      count.eventLinksRecorded++;
      if(seenEvents.has(eventId))count.duplicateConvoyEvents++;
      seenEvents.add(eventId);
      if(centerIds.has(eventId))count.linkedToCenter++;
    } else {
      count.eventLinksMissing++;
      remember('eventLinksMissing',thread.id,source.id);
    }
    const record={threadId:String(thread.id),eventId,lifecycle:tags.length===1&&unrecognized.length===0&&new Set(ids).size===ids.length?tags[0]:null,centerLinked:eventId!==null&&centerIds.has(eventId),malformedReplies:0,replies:[]};
    const seenVtcs=new Map();
    for(const message of messages){
      if(String(message.id)===String(source.id)||message.author?.bot===true)continue;
      // A formatted invitation line without a verifiable Discord human
      // author (or one posted by a webhook) is not a provenance-backed
      // invitation reply. Flag it for human review, never count an RSVP.
      if(!ID.test(String(message.author?.id||''))||
         message.webhook_id!=null){
        count.malformedReplies++;record.malformedReplies++;remember('malformedReplies',thread.id,message.id);continue;
      }
      const entry=readEntry(message.content||'');
      if(!entry){count.malformedReplies++;record.malformedReplies++;remember('malformedReplies',thread.id,message.id);continue;}
      record.replies.push({messageId:String(message.id),vtcId:entry.vtcId,response:entry.response});
      if(seenVtcs.has(entry.vtcId))count.duplicateVtcReplies++;
      else seenVtcs.set(entry.vtcId,new Set());
      if(entry.response!=='not-recorded')seenVtcs.get(entry.vtcId).add(entry.response);
    }
    for(const responses of seenVtcs.values()){
      count.invitedVtcs++;
      const response=responses.size===1?[...responses][0]:'not-recorded';
      if(response==='accepted')count.recordedAccepted++;
      else if(response==='declined')count.recordedDeclined++;
      else if(response==='pending')count.recordedPending++;
      else count.replyNotRecorded++;
    }
    inventory.push(record);
  }
  const result=Object.freeze({
    version:1,readOnly:true,sourceForumVerified:true,
    tagSchemaVerified,
    invitationDecisionsVerified:false,staffApprovalsVerified:false,
    bookingsCreated:0,observedAt:new Date(nowMs).toISOString(),
    ...count
  });
  if(!trustedInvitationObservation(result,nowMs))refuse();
  if(typeof onPrivateReview==='function')onPrivateReview({version:1,observedAt:result.observedAt,...pointers});
  if(typeof onPrivateInventory==='function')onPrivateInventory({version:1,observedAt:result.observedAt,rows:inventory});
  return result;
}
function trustedInvitationObservation(x,nowMs=Date.now()){
  if(!x||typeof x!=='object'||Array.isArray(x)||
    !Number.isSafeInteger(nowMs)||nowMs<=0||
    x.version!==1||x.readOnly!==true||
    x.sourceForumVerified!==true||
    typeof x.tagSchemaVerified!=='boolean'||
    x.invitationDecisionsVerified!==false||
    x.staffApprovalsVerified!==false||x.bookingsCreated!==0||
    typeof x.observedAt!=='string'||!/Z$/.test(x.observedAt))return null;
  const t=Date.parse(x.observedAt);
  if(!Number.isFinite(t)||t>nowMs+5*60*1000||nowMs-t>MAX_AGE_MS||
    FIELD_NAMES.some(k=>!Number.isSafeInteger(x[k])||
      x[k]<0||x[k]>100000))return null;
  // An unresolved Forum mapping cannot yield any certified lifecycle count.
  // Keep a tampered aggregate from showing plausible but invented statuses.
  if(x.tagSchemaVerified===false&&
    (x.ongoingThreads!==0||x.doneThreads!==0||
     x.completedThreads!==0||x.tagIssues!==x.convoyThreads))return null;
  if(x.ongoingThreads+x.doneThreads+x.completedThreads+x.tagIssues!==x.convoyThreads||
    x.eventLinksRecorded+x.eventLinksMissing!==x.convoyThreads||
    x.recordedAccepted+x.recordedDeclined+x.recordedPending+x.replyNotRecorded!==x.invitedVtcs||
    x.duplicateConvoyEvents>x.eventLinksRecorded||
    x.linkedToCenter>x.eventLinksRecorded)return null;
  // Disallow accidental unencrypted personal/event fields in this value.
  if(Object.keys(x).some(k=>![
    'version','readOnly','sourceForumVerified','tagSchemaVerified','invitationDecisionsVerified',
    'staffApprovalsVerified','bookingsCreated','observedAt',...FIELD_NAMES
  ].includes(k)))return null;
  return x;
}
function renderInvitationDashboardSource(value,nowMs=Date.now()){
  const invitations=trustedInvitationObservation(value,nowMs);
  const invitationLifecycle=invitations?.tagSchemaVerified===true
    ? ' · ongoing **'+invitations.ongoingThreads+
      '** · invitations done **'+invitations.doneThreads+
      '** · convoys completed **'+invitations.completedThreads+'**'
    : ' · Forum lifecycle tag names UNVERIFIED (status counts withheld)';
  const invitationLine=invitations
    ? 'Visible convoy threads **'+invitations.convoyThreads+
      '** · documented unique VTC invites **'+invitations.invitedVtcs+
      '** (per thread)'+invitationLifecycle+
      '.\nFor Staff review: duplicate VTC replies **'+invitations.duplicateVtcReplies+
      '** · invalid replies **'+invitations.malformedReplies+
      '** · tag problems **'+invitations.tagIssues+
      '** · event links missing **'+invitations.eventLinksMissing+
      '** · duplicate convoy event links **'+invitations.duplicateConvoyEvents+
      '** · event links matched to current Center **'+invitations.linkedToCenter+
      '**.\nRecorded response labels: accepted **'+invitations.recordedAccepted+
      '** · declined **'+invitations.recordedDeclined+
      '** · pending **'+invitations.recordedPending+
      '** · not recorded / conflicting **'+invitations.replyNotRecorded+
      '**. Duplicate event threads require Staff reconciliation; per-thread totals are not deduplicated across those threads. Source reports only, NOT verified approvals or participation.'
    : 'Unavailable — private Invitation Tracker source missing, stale, unreadable or incomplete; no invitation totals certified.';
  return invitationLine;
}
function createDiscordReader({token,transport=fetch}={}){
  if(typeof token!=='string'||token.length<20||token.length>1024||
    /[\r\n]/.test(token)||typeof transport!=='function')refuse();
  function requestScope(route){
    if(route==='/channels/'+FORUM)return 'FORUM';
    if(route==='/guilds/'+GUILD+'/threads/active')return 'ACTIVE';
    if(route.startsWith('/channels/'+FORUM+'/threads/archived/public?'))return 'ARCHIVE';
    if(/^\/channels\/[1-9]\d{15,20}\/messages\?/.test(route))return 'MESSAGES';
    if(route==='/users/@me'||route==='/guilds/'+GUILD+'/channels'||route==='/guilds/'+GUILD+'/roles'||
       (route.startsWith('/guilds/'+GUILD+'/members/')&&ID.test(route.split('/').at(-1))))return 'METADATA';
    return null;
  }
  async function get(route){
    const scope=requestScope(route);if(!scope)refuse();
    const response=await transport(API+route,{
      method:'GET',redirect:'error',
      headers:{Authorization:'Bot '+token,
        'User-Agent':'Kings-Invitation-Source-Read-Only'},
      signal:AbortSignal.timeout(15000)
    });
    if(!response||response.ok!==true||response.status!==200){
      if([401,403,404].includes(response?.status))
        refuse(scope==='METADATA'?'ACCESS_DENIED':'ACCESS_DENIED_'+scope,response.status);
      if(response?.status===429)refuse('RATE_LIMITED');
      refuse('API_UNAVAILABLE');
    }
    const raw=await response.text();
    if(raw.length>4*1024*1024)refuse();
    try{return JSON.parse(raw);}catch{refuse();}
  }
  return {get};
}
// Only called after a denied GET on the owner-configured forum. Reuse the
// existing bot effective-permission evaluator. No new target by permissive
// name match, no human member roster, no channel content, no permission write.
// Return fixed conclusions only; channel/role metadata stays runner-local.
async function diagnoseInvitationForumAccess({token,transport=fetch}={}){
  try{
    const {PERMISSIONS,basePermissions,effectiveChannelPermissions}=require('./discord-permission-audit');
    const {get}=createDiscordReader({token,transport});
    const channels=await get('/guilds/'+GUILD+'/channels');
    if(!Array.isArray(channels))return 'METADATA_UNVERIFIED';
    const matches=channels.filter(c=>c?.id===FORUM);
    if(!matches.length)return 'TARGET_NOT_IN_CHANNEL_LIST';
    if(matches.length!==1)return 'METADATA_UNVERIFIED';
    const target=matches[0];
    if(Number(target.type)!==15||(target.guild_id!=null&&target.guild_id!==GUILD))
      return 'TARGET_IDENTITY_MISMATCH';
    const bits=x=>typeof x==='string'&&/^\d{1,30}$/.test(x);
    if(!Array.isArray(target.permission_overwrites))return 'METADATA_UNVERIFIED';
    const overwriteKeys=new Set();
    for(const o of target.permission_overwrites){
      if(!ID.test(String(o?.id||''))||![0,1].includes(o.type)||!bits(o.allow)||!bits(o.deny)||
         (BigInt(o.allow)&BigInt(o.deny))!==0n)return 'METADATA_UNVERIFIED';
      const k=o.type+':'+o.id;if(overwriteKeys.has(k))return 'METADATA_UNVERIFIED';overwriteKeys.add(k);
    }
    const bot=await get('/users/@me');
    if(bot?.bot!==true||typeof bot.id!=='string'||!ID.test(bot.id))return 'METADATA_UNVERIFIED';
    const roles=await get('/guilds/'+GUILD+'/roles');
    if(!Array.isArray(roles)||!roles.length||roles.some(r=>typeof r?.id!=='string'||!ID.test(r.id)||!bits(r.permissions)))
      return 'METADATA_UNVERIFIED';
    const roleIds=new Set(roles.map(r=>r.id));
    if(roleIds.size!==roles.length||!roleIds.has(GUILD))return 'METADATA_UNVERIFIED';
    const self=await get('/guilds/'+GUILD+'/members/'+bot.id);
    if(self?.user?.id!==bot.id||!Array.isArray(self.roles)||new Set(self.roles).size!==self.roles.length||
       self.roles.some(id=>typeof id!=='string'||!roleIds.has(id)||id===GUILD))
      return 'METADATA_UNVERIFIED';
    const base=basePermissions(GUILD,self.roles,roles);
    if((base&PERMISSIONS.ADMINISTRATOR)!==0n)return 'BOT_ADMINISTRATOR_BYPASS_REVIEW_REQUIRED';
    const effective=effectiveChannelPermissions(target,GUILD,bot.id,self.roles,base);
    const view=(effective&PERMISSIONS.VIEW_CHANNEL)!==0n;
    const history=(effective&PERMISSIONS.READ_MESSAGE_HISTORY)!==0n;
    return !view&&!history?'MISSING_VIEW_AND_HISTORY':!view?'MISSING_VIEW_CHANNEL':
      !history?'MISSING_READ_MESSAGE_HISTORY':'METADATA_READ_BITS_PRESENT_ACCESS_DENIED';
  }catch{return 'METADATA_UNVERIFIED';}
}
async function readInvitationTracker({token,transport=fetch,
  centerReport=null,nowMs=Date.now(),tagIds=null,onPrivateReview=null,onPrivateInventory=null}={}){
  const {get}=createDiscordReader({token,transport});
  const forum=await get('/channels/'+FORUM);
  if(forum?.id!==FORUM||forum?.guild_id!==GUILD||Number(forum?.type)!==15)refuse('FORUM_MISMATCH');
  if(!Array.isArray(forum.available_tags))refuse();
  // Guide-only threads are documentation, not convoy invitations.
  const {guideTagIds}=approvedTags(forum,tagIds);
  const active=await get('/guilds/'+GUILD+'/threads/active');
  if(!Array.isArray(active?.threads))refuse('ACTIVE_THREAD_LIST');
  const collected=new Map();
  // Active/archived inventories are separate snapshots. A duplicate thread
  // would otherwise be silently overwritten, masking a tag/status race.
  // Fail closed and retry the read-only scan instead of certifying it.
  function collectThread(t){
    const id=String(t?.id||'');
    if(!ID.test(id)||String(t?.parent_id)!==FORUM||
      !Array.isArray(t?.applied_tags)||collected.has(id))
      refuse('SOURCE_INCONSISTENT');
    collected.set(id,t);
    if(collected.size>MAX_THREADS)refuse('SOURCE_INCONSISTENT');
  }
  for(const t of active.threads)if(String(t?.parent_id)===FORUM)
    collectThread(t);
  let before=null,complete=false;
  for(let page=0;page<10;page++){
    const query='/channels/'+FORUM+'/threads/archived/public?limit=100'+
      (before?'&before='+encodeURIComponent(before):'');
    const response=await get(query);
    if(!Array.isArray(response?.threads)||
      typeof response.has_more!=='boolean')refuse('ARCHIVE_PAGE_INCOMPLETE');
    for(const t of response.threads){
      if(String(t.parent_id)!==FORUM)refuse();
      collectThread(t);
    }
    if(!response.has_more){complete=true;break;}
    const last=response.threads.at(-1);
    const next=last?.thread_metadata?.archive_timestamp;
    // Before-cursors must move strictly backward, never repeat or jump
    // forward. A drifting page is not proof that the archive is complete.
    const parsed=archiveCursorInstant(next);
    if(parsed===null||next===before||
       (before!==null&&(archiveCursorInstant(before)===null||
         parsed>=archiveCursorInstant(before))))
      refuse('ARCHIVE_PAGE_INCOMPLETE');
    before=next;
  }
  if(!complete)refuse('ARCHIVE_PAGE_INCOMPLETE'); // never silently treat partially read archive as complete
  const messagesByThread=new Map();
  for(const t of collected.values()){
    if(guideOnlyThread(t,guideTagIds))continue;
    if(/^\s*\[?test\]?(?:\s|[-_:])/i.test(t.name||'')||
      /\btemplate\b/i.test(t.name||''))continue;
    let all=[],beforeId=null,done=false;
    for(let page=0;page<5;page++){
      const route='/channels/'+t.id+'/messages?limit=100'+
        (beforeId?'&before='+encodeURIComponent(beforeId):'');
      const messages=await get(route);
      if(!Array.isArray(messages)||messages.length>100)refuse('MESSAGE_PAGE_INCOMPLETE');
      let cursor=beforeId;
      for(const message of messages){
        if(!ID.test(String(message?.id||''))||
          (beforeId!==null&&BigInt(message.id)>=BigInt(beforeId))||
          (messages.length===100&&cursor!==null&&BigInt(message.id)>=BigInt(cursor))||
          (message.channel_id!=null&&String(message.channel_id)!==String(t.id)))
          refuse('MESSAGE_PAGE_INCOMPLETE');
        cursor=String(message.id);
      }
      all=all.concat(messages);
      if(all.length>MAX_MESSAGES)refuse();
      if(messages.length<100){done=true;break;}
      const next=messages.at(-1)?.id;
      if(!ID.test(String(next||''))||next===beforeId)refuse('MESSAGE_PAGE_INCOMPLETE');
      beforeId=next;
    }
    if(!done)refuse('MESSAGE_PAGE_INCOMPLETE');
    messagesByThread.set(String(t.id),all);
  }
  return summarizeTracker({forum,threads:[...collected.values()],
    messagesByThread,centerReport,nowMs,tagIds,onPrivateReview,onPrivateInventory});
}
// Optional private repair pointers are never part of the public/aggregate
// observation. Render only in the existing protected Event Leadership channel.
function trustedInvitationRepairQueue(queue,observation,nowMs=Date.now()){
  const source=trustedInvitationObservation(observation,nowMs);
  if(!source||!queue||Object.keys(queue).sort().join(',')!==
    'eventLinksMissing,malformedReplies,observedAt,version'||
    queue.version!==1||queue.observedAt!==source.observedAt)return null;
  const seen=new Set();
  for(const kind of ['eventLinksMissing','malformedReplies']){
    const refs=queue[kind];
    if(!Array.isArray(refs)||refs.length!==Math.min(2,source[kind]))return null;
    for(const ref of refs){
      if(!ref||Object.keys(ref).sort().join(',')!=='messageId,threadId'||
        typeof ref.threadId!=='string'||typeof ref.messageId!=='string'||
        !ID.test(ref.threadId)||!ID.test(ref.messageId)||
        (kind==='eventLinksMissing'&&ref.threadId!==ref.messageId)||
        (kind==='malformedReplies'&&ref.threadId===ref.messageId)||
        seen.has(ref.messageId))return null;
      seen.add(ref.messageId);
    }
  }
  return queue;
}
function renderInvitationRepairQueue(state,nowMs=Date.now()){
  const source=state?.invitationSourceObservation;
  const queue=trustedInvitationRepairQueue(state?.invitationRepairQueue,source,nowMs);
  if(!queue)return 'Original invitation repair links unavailable — use the existing Invitation Tracker forum.';
  const lines=[];
  for(const [kind,label] of [['eventLinksMissing','Missing event link'],['malformedReplies','Invalid reply format']]){
    const refs=queue[kind];
    if(!refs.length)continue;
    lines.push(label+' **'+source[kind]+'**: '+refs.map((ref,i)=>
      '['+(i+1)+'](https://discord.com/channels/'+GUILD+'/'+ref.threadId+'/'+ref.messageId+')').join(' · ')+
      (source[kind]>refs.length?' (+'+(source[kind]-refs.length)+' more in forum)':''));
  }
  if(!lines.length)return 'No observed missing event links or invalid replies.';
  return lines.join('\n');
}
module.exports={GUILD,FORUM,MODES,GUIDE_TAG,canonicalTagName,
  archiveCursorInstant,readEntry,eventIdFrom,approvedTags,summarizeTracker,
  trustedInvitationObservation,renderInvitationDashboardSource,readInvitationTracker,
  trustedInvitationRepairQueue,renderInvitationRepairQueue,diagnoseInvitationForumAccess};
