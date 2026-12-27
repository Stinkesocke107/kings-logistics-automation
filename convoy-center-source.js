'use strict';
// A single immutable human-input generation in the existing in-runner report.
// No separate event store, no Discord writes, no raw message text in logs.
const crypto=require('node:crypto');
const {departureFromRecord,verifiedUtcInstant}=require('./convoy-time-utils');
const ID=/^\d{17,22}$/;
const eventId=value=>typeof value==='string'&&/^\d{1,12}$/.test(value)&&BigInt(value)>0n?String(BigInt(value)):null;
const order=(a,b)=>BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0;
const unique=values=>[...new Set(values.filter(Boolean))];
// Discord Channel objects can omit applied_tags when the forum thread has
// no tags (the field is optional). Normalize only absence; reject malformed
// or duplicate tag IDs instead of treating them as empty.
function forumTagIds(tags){
  if(tags===undefined)return [];
  if(!Array.isArray(tags)||tags.length>5||tags.some(id=>typeof id!=='string'||!/^\d+$/.test(id))||new Set(tags).size!==tags.length)
    throw Error('CONVOY_FORUM_TAGS_INVALID');
  return [...tags].sort();
}
function humanMessages(messages,threadId){
  if(!Array.isArray(messages)||!ID.test(String(threadId||'')))throw Error('Convoy source messages unavailable');
  const seen=new Set(),human=[];
  for(const m of messages){
    if(!ID.test(String(m?.id||''))||seen.has(m.id)||!m.author?.id||
      (m.channel_id!=null&&String(m.channel_id)!==String(threadId)))throw Error('Convoy source message identity invalid');
    seen.add(m.id);
    // Webhook/system messages do not provide human event identity or overrides.
    if(m.id===threadId||(m.author.bot!==true&&!m.webhook_id))human.push(m);
  }
  if(!human.some(m=>m.id===threadId))throw Error('Convoy original starter unavailable');
  return human.sort(order);
}
function urls(text){
  return unique(Array.from(String(text||'').matchAll(/https?:\/\/(?:www\.)?truckersmp\.com\/events\/(\d{1,12})(?!\d)/gi),m=>eventId(m[1])));
}
function explicitIds(text){
  const found=[];
  // A correction must use an intentional input field. Chat links/quotes
  // are not authorized replacements for the stored event reference.
  for(const raw of String(text||'').split(/\r?\n/)){
    const line=raw.replace(/[*_~`]/g,'').trim();
    if(line.startsWith('>'))continue;
    const match=/^(?:[-#]\s*)?(?:truckersmp\s+event(?:\s+(?:link|url|id))?|event\s+(?:link|url|id))\s*[:#-]\s*(.+)$/i.exec(line);
    if(!match)continue;
    const rhs=match[1].trim();
    const id=eventId(rhs);
    if(id)found.push(id);
    else found.push(...urls(rhs));
  }
  return unique(found);
}
function fingerprint(messages,threadId){
  const input=humanMessages(messages,threadId).map(m=>[
    m.id,String(m.author.id),String(m.content||''),m.edited_timestamp||null,
    (m.attachments||[]).map(a=>[String(a.id||''),a.filename||null,a.content_type||null,a.size??null,a.width??null,a.height??null])
      .sort((a,b)=>a[0].localeCompare(b[0]))
  ]);
  // Discord attachment CDN URLs may rotate even though the same upload has
  // not changed. The stable attachment identity and metadata are sufficient.
  return crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
}
async function resolveIdentity(messages,threadId,authorizedCorrection=async()=>false){
  const human=humanMessages(messages,threadId),starter=human.find(m=>m.id===threadId);
  const declared=explicitIds(starter.content),candidates=declared.length?declared:urls(starter.content);
  let current=candidates.length===1?candidates[0]:null;
  let source=current?starter.id:null,conflict=candidates.length>1,correction=null;
  for(const m of human){
    if(m.id===threadId)continue;
    let ids=explicitIds(m.content);
    // Initial missing link can be supplied as a sole URL by authorized Staff.
    // Once an ID exists, a different unlabeled conversational URL never replaces it.
    if(!ids.length&&!current&&/^\s*<?https?:\/\/(?:www\.)?truckersmp\.com\/events\/\d{1,12}(?:-[^\s>]+)?\/?\>?\s*$/i.test(m.content||''))ids=urls(m.content);
    if(!ids.length)continue;
    if(ids.length!==1){conflict=true;continue;}
    const choice=ids[0];
    if(choice===current&&!conflict)continue;
    if(!await authorizedCorrection(m)){conflict=true;continue;}
    // An approved explicit replacement resolves an earlier source ambiguity.
    // Even when an original ID was absent, old approvals cannot be applied
    // to the newly identified event without a fresh human decision.
    current=choice;source=m.id;correction=m.id;conflict=false;
  }
  return {version:1,digest:fingerprint(messages,threadId),
    identityStatus:conflict?'conflict':current?'verified':'missing',
    eventId:conflict?null:current,sourceMessageId:conflict?null:source,
    correctionMessageId:conflict?null:correction};
}
function assertSameSource(item,messages){
  const s=item?.centerSource;
  if(s?.version!==1||!['verified','missing','conflict'].includes(s.identityStatus)||
    typeof s.digest!=='string'||s.digest!==fingerprint(messages,item.threadId)||
    (s.identityStatus==='verified'&&(!eventId(s.eventId)||String(item.eventId)!==s.eventId))||
    (s.identityStatus!=='verified'&&(s.eventId!==null||item.eventId!=null)))
    throw Error('CONVOY_CENTER_SOURCE_CHANGED_OR_UNVERIFIED');
  return s;
}
function assertTruckersMpIdentity(event,expected){
  if(!eventId(String(expected||''))||eventId(String(event?.id||''))!==String(expected))
    throw Error('CONVOY_TRUCKERSMP_IDENTITY_MISMATCH');
}
// Do not let a blank form field consume the next labelled line or resurrect
// an older value after a later explicit field correction.
function normalizeEventType(value){
  const text=String(value||'').trim().toLowerCase();
  return ['Kings Convoy','Partner Convoy','External Convoy'].find(type=>type.toLowerCase()===text)||null;
}
function readLabeledField(text,labels){
  const names=labels.map(x=>String(x).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  const pattern=new RegExp('^(?:[-#>]+[ \\t]*)?(?:'+names+')[ \\t]*(?::|-)[ \\t]*(.*)$','i');
  const lines=String(text||'').replace(/\r/g,'').split('\n');
  const clean=raw=>raw.replace(/[*_`~]/g,'').trim();
  const category=labels.some(x=>/^(?:event type|convoy type|type)$/i.test(x));
  for(let i=0;i<lines.length;i++){
    const match=pattern.exec(clean(lines[i]));
    if(!match)continue;
    let rawValue=match[1].trim();
    // Existing Discord form templates use blockquotes and occasionally the
    // exact category on the line directly below its heading. Preserve them.
    // Never consume another field label or arbitrary following discussion.
    if(category&&!rawValue&&i+1<lines.length){
      const continuation=clean(lines[i+1]).replace(/^[-#>]+[ \t]*/,'');
      if(normalizeEventType(continuation))rawValue=continuation;
    }
    return {value:rawValue&&!/^(?:n\/?a|none|tbd|todo|unknown|-|hh:mm(?:\s+utc)?)$/i.test(rawValue)?rawValue:null,rawValue};
  }
  return null;
}
// Compare the previous category parser on the same in-memory source; only
// boolean evidence is stored. This detects a format regression without
// publishing Forum text, IDs, authors or labels.
function previousCategoryObserved(messages,threadId){
  const legacy=(text,starter=false)=>{
    const raw=String(text||'').replace(/\r/g,'').trim().replace(/[*_`~]/g,'');
    const pattern=starter?/(?:^|\n)\s*(?:[-#>]+\s*)?(?:Event Type|Convoy Type|Type)\s*(?::|-)\s*([^\n]+)/i:
      /(?:^|\n)\s*(?:[-#>]+\s*)?(?:Event Type|Convoy Type)\s*(?::|-)\s*([^\n]+)/i;
    const value=pattern.exec(raw)?.[1]?.trim();
    return value&&!/^(?:n\/?a|none|tbd|todo|unknown|-|hh:mm(?:\s+utc)?)$/i.test(value)?value:null;
  };
  const ordered=[...messages].filter(m=>!m.author?.bot&&!m.webhook_id).sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:BigInt(a.id)<BigInt(b.id)?1:0);
  const value=ordered.map(m=>legacy(m.content)).find(Boolean)||legacy(ordered.find(m=>m.id===threadId)?.content,true);
  return normalizeEventType(value)!==null;
}
function slotReview(text,image,slotField){
  const raw=String(text||slotField?.rawValue||'').trim();
  const negative=/^(?:no|none|n\/?a|tbd|unknown|pending|waiting|unconfirmed|requested|request)(?:\s|$)|\b(?:not\s+confirmed|not\s+booked|slot\s+(?:cancelled|canceled|pending|requested|unconfirmed))\b/i.test(raw);
  if(!image||!slotField)return {imageUsable:!!image,conflict:false};
  const imageId=String(image.messageId||''),fieldId=String(slotField.messageId||'');
  const comparable=ID.test(imageId)&&ID.test(fieldId);
  // A later pending/cleared slot entry cannot be overridden by an older
  // image. Keep the evidence for Staff review without certifying a slot.
  const explicitClear=slotField.value===null;
  const olderImage=comparable?BigInt(imageId)<BigInt(fieldId):true;
  const sameImage=comparable&&imageId===fieldId;
  const conflict=(negative&&(olderImage||sameImage))||(explicitClear&&olderImage);
  return {imageUsable:!conflict,conflict};
}
const FIELD_NAMES=Object.freeze({
  eventName:'Event name',organizer:'Organizer',category:'Event category',date:'Event date',
  meetingTime:'Meeting time',departureTime:'Departure time (UTC)',server:'Server',
  meetingPoint:'Meeting point',route:'Route',kingsSlot:'Kings slot',slotImage:'Slot image',
  eventLink:'TruckersMP event link',status:'Status'
});
const FIELD_STATES=new Set(['observed','missing','unavailable','review','optional']);
const hasText=x=>typeof x==='string'&&x.trim().length>0;
function inspectConvoyFields(item){
  const p=item.validation?.parsed||{},ck=item.validation?.checks||{};
  const synced=item.truckersmpSync?.ok===true&&item.truckersmpSync?.authoritative===true&&
    String(item.truckersmp?.id||'')===String(item.eventId||'')&&item.centerSource?.identityStatus==='verified';
  const publicField=value=>synced?(hasText(value)?'observed':'missing'):'unavailable';
  const observed=bool=>bool?'observed':'missing';
  const image=!!(p.kingsSlotImage||item.kingsSlotImage);
  return {version:1,advisoryOnly:true,fields:{
    eventName:publicField(item.truckersmp?.name),
    organizer:publicField(item.truckersmp?.hostVtc||item.truckersmp?.organizer),
    category:observed(['Kings Convoy','Partner Convoy','External Convoy'].includes(p.eventType)),
    date:observed(typeof p.eventDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(p.eventDate)&&verifiedUtcInstant(p.eventDate+'T00:00:00Z')!==null),
    meetingTime:item.eventTimeValid===true?'observed':hasText(p.meetupTime)?'review':'missing',
    departureTime:synced?observed(departureFromRecord(item)!==null):'unavailable',
    server:publicField(item.truckersmp?.server),
    meetingPoint:observed(hasText(p.meetup)),
    route:observed(hasText(p.route)||(hasText(p.start)&&hasText(p.destination))),
    kingsSlot:item.slotEvidenceConflict?'review':observed(ck.kingsSlotConfirmed===true),
    slotImage:image?'observed':'missing',
    eventLink:item.centerSource?.identityStatus==='conflict'||item.duplicateEventId?'review':
      item.centerSource?.identityStatus==='verified'?(synced?'observed':'unavailable'):'missing',
    status:['Submitted','Ready for Approval','Needs Information','Scheduled','Completed','Cancelled'].includes(item.status)?'observed':'review'
  }};
}
function summarizeConvoyFields(items){
  const fields=Object.fromEntries(Object.keys(FIELD_NAMES).map(k=>[k,{observed:0,missing:0,unavailable:0,review:0,optional:0}]));
  let reviewed=0,notReviewed=0,previousCategories=0,previousCategoriesLost=0,explicitCategoryClears=0;
  for(const item of items||[]){
    if(item.ignored||item.testThread)continue;
    const result=item.fieldReview;
    if(item.error||result?.version!==1||result.advisoryOnly!==true||
       Object.keys(fields).some(k=>!FIELD_STATES.has(result.fields?.[k]))){notReviewed++;continue;}
    reviewed++;
    if(item.categoryCompatibility?.previousObserved){previousCategories++;if(result.fields.category!=='observed'){if(item.categoryCompatibility.explicitClear)explicitCategoryClears++;else previousCategoriesLost++;}}
    for(const k of Object.keys(fields))fields[k][result.fields[k]]++;
  }
  return {version:1,advisoryOnly:true,reviewed,notReviewed,fields,categoryCompatibility:{previousCategories,previousCategoriesLost,explicitCategoryClears}};
}
module.exports={resolveIdentity,fingerprint,assertSameSource,assertTruckersMpIdentity,explicitIds,forumTagIds,
  readLabeledField,slotReview,normalizeEventType,previousCategoryObserved,inspectConvoyFields,summarizeConvoyFields,FIELD_NAMES};

