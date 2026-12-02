'use strict';
// A single closed month, explicitly confirmed by Kings CEO. This is report
// evidence, not reconstructed Discord thread IDs or individual attendance.
const evidence=require('./data/november-2026-report-convoy-evidence.json');
function reviewedNovemberParticipation(period, now=new Date(), input=evidence){
 if(period?.key!=='2026-11')return null;
 const start=new Date(period.start).getTime(),end=new Date(period.end).getTime();
 if(start!==Date.UTC(2026,10,1)||end!==Date.UTC(2026,11,1)||
    !Number.isFinite(new Date(now).getTime())||new Date(now).getTime()<end)
   throw Error('November participation evidence requires the closed original UTC month.');
 if(input?.version!==1||input.month!=='2026-11'||
    input.source!=='ceo-confirmed-november-convoy-list'||
    input.confirmedOn!=='2026-12-02'||input.scope!=='complete-month-organization-participation'||
    input.confirmedSlotCount!==null||!Array.isArray(input.entries)||input.entries.length!==22)
   throw Error('Invalid reviewed November participation source.');
 const keys=new Set();
 for(const entry of input.entries){
   if(!entry||!/^2026-11-(0[1-9]|[12][0-9]|30)$/.test(entry.date)||
      typeof entry.name!=='string'||!entry.name.trim()||
      ![null,'ETS2','ATS'].includes(entry.game)||
      !(entry.slotNote===null||typeof entry.slotNote==='string'))
     throw Error('Invalid reviewed November participation entry.');
   const key=entry.date+'|'+entry.name.trim().toLowerCase();
   if(keys.has(key))throw Error('Duplicate reviewed November participation entry.');
   keys.add(key);
 }
 return {count:keys.size,confirmedSlotCount:null,source:input.source,
   recordIds:[...keys].sort(),undatedRegistered:0,cancelledExcluded:0,notYetHeld:0};
}
module.exports={reviewedNovemberParticipation};
