'use strict';
// A single immutable human-input generation in the existing in-runner report.
// No separate event store, no Discord writes, no raw message text in logs.
const crypto=require('node:crypto');
const ID=/^\d{17,22}$/;
const eventId=value=>typeof value==='string'&&/^\d{1,12}$/.test(value)&&BigInt(value)>0n?String(BigInt(value)):null;
const order=(a,b)=>BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0;
const unique=values=>[...new Set(values.filter(Boolean))];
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
module.exports={resolveIdentity,fingerprint,assertSameSource,assertTruckersMpIdentity,explicitIds};
