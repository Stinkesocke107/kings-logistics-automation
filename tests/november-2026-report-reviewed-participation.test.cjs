'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {reviewedNovemberParticipation}=require('../monthly-report-reviewed-participation');
const evidence=require('../data/november-2026-report-convoy-evidence.json');
const period={key:'2026-11',start:new Date('2026-11-01T00:00:00Z'),end:new Date('2026-12-01T00:00:00Z')};
const now=new Date('2026-12-02T00:00:00Z');
test('CEO-confirmed November evidence counts exactly 22 distinct organization participations, no invented slots',()=>{
 const r=reviewedNovemberParticipation(period,now);
 assert.equal(r.count,22);assert.equal(r.recordIds.length,22);assert.equal(r.confirmedSlotCount,null);
 assert.equal(r.source,'ceo-confirmed-november-convoy-list');
 assert.equal(evidence.entries.filter(x=>x.date==='2026-11-22').length,2);
});
test('reviewed evidence never applies to other months or preview',()=>{
 for(const key of ['2026-10','2026-12','2027-11','preview'])assert.equal(reviewedNovemberParticipation({key},now),null);
 assert.throws(()=>reviewedNovemberParticipation(period,new Date('2026-11-30T00:00:00Z')),/closed original UTC month/);
});
test('reviewed evidence rejects duplicated or malformed entries and invented confirmed slot total',()=>{
 const clone=()=>JSON.parse(JSON.stringify(evidence));
 const d=clone();d.entries[1]=d.entries[0];assert.throws(()=>reviewedNovemberParticipation(period,now,d),/Duplicate/);
 const m=clone();m.entries[0].date='2026-11-31';assert.throws(()=>reviewedNovemberParticipation(period,now,m),/Invalid reviewed November participation entry/);
 const s=clone();s.confirmedSlotCount=22;assert.throws(()=>reviewedNovemberParticipation(period,now,s),/Invalid reviewed November participation source/);
});
test('monthly report uses confirmed November evidence before live calendar count but keeps original coverage gate',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../monthly-report-v2.js'),'utf8');
 assert.ok(s.indexOf('const reviewed=reviewedNovemberParticipation(period)')<s.indexOf('const overview = readJson(CONVOY_OVERVIEW_FILE'));
 assert.ok(s.indexOf('MONTHLY_REPORT_INCOMPLETE_UTC_COVERAGE')<s.indexOf('const convoys = loadConvoyParticipation(period);',s.indexOf('async function createMonthlyReport()')));
 assert.match(s,/confirmedSlotCount == null/);
 assert.match(s,/With Confirmed Kings Slot: \*\*Unavailable \/ not fully verified\*\*/);
});
