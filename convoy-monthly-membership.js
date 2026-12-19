'use strict';
// A non-content commitment to the exact registered occurrences included in
// a closed UTC month. The digest is stored with the aggregate, never a list
// of Discord IDs or individual event names.
const {createHash}=require('node:crypto');
const {validateInventory,participationFromHistory,monthPeriod}=require('./event-durable-history');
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
module.exports={membership};
