'use strict';
// A non-content commitment to the exact registered occurrences included in
// a closed UTC month. The digest is stored with the aggregate, never a list
// of Discord IDs or individual event names.
const {createHash}=require('node:crypto');
const {validateInventory,participationFromHistory,monthPeriod,registrationRows}=require('./event-durable-history');
const {eventDateInMonth}=require('./convoy-participation');
function fail(){throw Error('Convoy monthly membership unverified');}
function membership(ledger,key,now=Date.now()){
 validateInventory(ledger);
 const period=monthPeriod(key);
 if(!Number.isSafeInteger(now)||now<Number(period.end)||
    Date.parse(ledger.observedAt)<Number(period.end)||
    Date.parse(ledger.observedAt)>now+60000||
    now-Date.parse(ledger.observedAt)>30*60000)fail();
 const p=participationFromHistory(ledger,period,now);
 const selected=new Set(p.recordIds);
 const categorySplit={partner:0,external:0};
 const entries=[],types={kings:0,external:0,other:0};
 for(const row of ledger.rows){
  const id=row.eventId?'event:'+row.platformId+':'+row.eventId:'thread:'+row.threadId;
  if(!selected.has(id))continue;
  const date=eventDateInMonth(row,period);
  if(!date||+date<+period.start||+date>=+period.end)fail();
  const type=row.eventType==='Kings Convoy'?'kings':
    ['Partner Convoy','External Convoy'].includes(row.eventType)?'external':'other';
  types[type]++;
  if(row.eventType==='Partner Convoy')categorySplit.partner++;
  if(row.eventType==='External Convoy')categorySplit.external++;
  entries.push({id,source:row.source,threadId:row.threadId,date:date.toISOString().slice(0,10),type});
 }
 if(entries.length!==p.count||new Set(entries.map(e=>e.id)).size!==p.count)fail();
 entries.sort((a,b)=>a.id.localeCompare(b.id));
 const digest=createHash('sha256').update(JSON.stringify({version:1,key,entries})).digest('hex');
 return {key,total:p.count,...types,digest,entries,categorySplit};
}
// Commit to all dated registration identities and facts, including cancelled
// entries and status/slot changes that can leave elapsed totals unchanged.
function registrationMembership(ledger,key,now=Date.now()){
 const {end}=monthPeriod(key);
 if(!Number.isSafeInteger(now)||now<Number(end)||
    Date.parse(ledger.observedAt)<Number(end)||
    Date.parse(ledger.observedAt)>now+60000||
    now-Date.parse(ledger.observedAt)>30*60000)fail();
 const entries=registrationRows(ledger,key).map(row=>({
  source:row.source,threadId:row.threadId,eventId:row.eventId,platformId:row.platformId,
  date:row.eventDate,departure:row.departureAtUtc,status:row.status,type:row.eventType,
  confirmedSlot:row.confirmedKingsSlot
 })).sort((a,b)=>(a.source+':'+a.threadId).localeCompare(b.source+':'+b.threadId));
 return createHash('sha256').update(JSON.stringify({version:1,key,entries})).digest('hex');
}
// A retained historical row is useful for reporting, but is not a fresh
// observation of the original. Check ALL known records for the month, not
// only the rows admitted to elapsed totals (including cancelled and drafts).
// Undated records with no attributable month remain separate review items.
function monthSourceReview(ledger,key,now=Date.now(),report=null){
 validateInventory(ledger);
 const period=monthPeriod(key),start=+period.start,end=+period.end;
 if(!Number.isSafeInteger(now)||now<start||Date.parse(ledger.observedAt)>now+60000||
    now-Date.parse(ledger.observedAt)>30*60000)fail();
 const inside=n=>Number.isFinite(n)&&n>=start&&n<end;
 const validDay=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const n=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===value?n:null;
 };
 const review={key,calendarClosed:now>=end,center:0,legacy:0,stale:0,missingOriginal:0,
  invalid:0,unregistered:0,recoveredDates:0,unallocated:0};
 const center=new Map(),unallocated=new Set();
 const sourceRows=new Map();
 for(const row of ledger.rows){
  const k=row.source+':'+row.threadId;
  const date=eventDateInMonth(row,period);
  const departure=Date.parse(row.departureAtUtc||'');
  if(row.source==='convoy-center')sourceRows.set(row.threadId,row);
  if(!date){
   if(inside(departure))review.invalid++;
   else if(!Number.isFinite(departure))unallocated.add(k);
   continue;
  }
  if(!inside(+date))continue;
  if(row.source==='convoy-center'){review.center++;center.set(row.threadId,row);}
  else review.legacy++;
  if(row.lastSeenAt!==ledger.observedAt)review.stale++;
  if(!row.eventDate)review.recoveredDates++;
 }
 if(report!==null){
  const generated=Date.parse(report?.generatedAt||'');
  if(report?.mode!=='READ_ONLY'||report.guildId!=='1114967437788577792'||report.forumId!=='1550619824005062697'||
     !Array.isArray(report.threads)||report.threads.some(t=>t?.error)||
     !Number.isFinite(generated)||generated>now+60000||now-generated>30*60000)fail();
  const seen=new Set();
  for(const t of report.threads){
   const id=String(t?.threadId||'');if(!id||seen.has(id))fail();seen.add(id);
   if(t.ignored||t.testThread||/^\s*\[?test\]?(?:\s|[-_:])/i.test(String(t.name||''))) {
    // A formerly registered real record must not become invisible at close.
    if(center.has(id))review.invalid++;
    continue;
   }
   const row=sourceRows.get(id);
   const p=t.validation?.parsed||{};
   const day=validDay(p.eventDate);
   const departure=Date.parse(p.departureAtUtc||t.departureAtUtc||'');
   const attributed=inside(day??departure)||center.has(id);
   if(!attributed){
    if(!row&&day===null&&!Number.isFinite(departure))unallocated.add('convoy-center:'+id);
    continue;
   }
   if(!row){review.unregistered++;continue;}
   if(!center.has(id)||t.duplicateEventId||t.centerSource?.identityStatus==='conflict'||
      String(t.eventId||'')!==String(row.eventId||'')||t.status!==row.status||
      (day!==null&&row.eventDate&&day!==validDay(row.eventDate)))review.invalid++;
  }
  for(const id of center.keys())if(!seen.has(id))review.missingOriginal++;
 }
 review.unallocated=unallocated.size;
 review.knownSourceComplete=review.stale===0&&review.missingOriginal===0&&review.invalid===0&&review.unregistered===0;
 review.ready=review.calendarClosed&&review.knownSourceComplete;
 return review;
}
module.exports={membership,registrationMembership,monthSourceReview};
