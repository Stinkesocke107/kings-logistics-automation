'use strict';
// Anonymous Discord role observations, not admissions or complete membership history.
// Untagged legacy records are never promoted to the current source.
const SOURCE='discord-driver-trial-role-observation';
const TYPES=new Set(['join','leave','name_change','role_transition']);
const DAY=86400000;
function observedPeriods(history,now=Date.now()){
  const unavailable={week:'Unavailable — no verified source-tagged Driver observations.',month:'Unavailable — no verified source-tagged Driver observations.'};
  if(!Number.isFinite(now)||history?.version!==2||!Array.isArray(history.events))return unavailable;
  const updated=Date.parse(history.updatedAt||''),initialized=Date.parse(history.initializedAt||'');
  if(!Number.isFinite(updated)||!Number.isFinite(initialized)||initialized>updated||updated>now)return unavailable;
  const tagged=[];
  for(const event of history.events){
    if(event?.source!==SOURCE)continue;
    const at=Date.parse(event.occurredAt||'');
    if(!TYPES.has(event.type)||!Number.isFinite(at)||at<initialized||at>updated||
      Object.keys(event).some(key=>!['type','occurredAt','source'].includes(key)))return unavailable;
    tagged.push({type:event.type,at});
  }
  const date=new Date(now),day=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate());
  const weekEnd=day-((date.getUTCDay()+6)%7)*DAY;
  const monthEnd=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),1);
  const monthStart=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()-1,1);
  const render=(start,end,key)=>{
    const rows=tagged.filter(e=>e.at>=start&&e.at<end);
    if(!rows.length)return key+' UTC · No source-tagged observations recorded; totals unavailable, not zero.';
    const count=type=>rows.filter(e=>e.type===type).length;
    return key+' UTC · Observed role additions **'+count('join')+'** · removals **'+count('leave')+
      '** · Driver/Trial transitions **'+count('role_transition')+'** · name changes **'+count('name_change')+
      '**. Recorded changes only; coverage unverified. Not HR admissions or confirmed Kings exits.';
  };
  return {week:render(weekEnd-7*DAY,weekEnd,new Date(weekEnd-7*DAY).toISOString().slice(0,10)),
    month:render(monthStart,monthEnd,new Date(monthStart).toISOString().slice(0,7))};
}
module.exports={SOURCE,observedPeriods};
