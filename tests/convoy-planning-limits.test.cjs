const {test}=require('node:test');const assert=require('node:assert/strict');const {evaluate}=require('../convoy-planning-limits');
function entry(id,type,date,departure,status='Scheduled'){return {eventId:String(id),threadId:String(id),name:'Convoy '+id,status,validation:{parsed:{eventType:type,eventDate:date,departureAtUtc:departure}}};}
test('operational planning uses 3 total/day including Kings, 30/month External and Partner separately',()=>{
  const items=[];
  for(let i=0;i<31;i++)items.push(entry(1000+i,'External Convoy',
    '2026-11-'+String(i<3?1:i).padStart(2,'0'),null));
  for(let i=30;i<34;i++)items.push(entry(i,'Partner Convoy','2026-11-01',null));
  items.push(entry(90,'Kings Convoy','2026-11-01',null));
  items.push(entry(91,'External Convoy','2026-11-01',null,'Cancelled'));
  const result=evaluate(items);
  assert.equal(result.version,2);
  assert.equal(result.months['2026-11'].external,31);
  assert.equal(result.months['2026-11'].partner,4);
  assert.equal(result.months['2026-11'].kings,1);
  assert.equal(result.days['2026-11-01'].total,8);
  assert.ok(result.warnings.some(w=>w.code==='external-month-over-limit'));
  assert.ok(result.warnings.some(w=>w.code==='total-day-over-limit'&&w.limit===3));
  assert.ok(result.warnings.some(w=>w.code==='external-month-threshold'&&w.threshold===30));
  assert.equal(result.warnings.some(w=>w.code==='external-day-over-limit'||w.code==='partner-day-over-limit'),false);
  assert.deepEqual({...result.limits},{dailyTotal:3,partnerMonthly:30,externalMonthly:30,kingsMonthly:null,separationMinutes:120});
  assert.equal(result.freeSlotsCertified,false);
  assert.equal(result.historicalApprovalsVerified,false);
});
test('departure gap uses start time across types and midnight',()=>{const r=evaluate([entry(1,'Kings Convoy','2026-11-01','2026-11-01T23:30:00Z'),entry(2,'Partner Convoy','2026-11-02','2026-11-02T00:30:00Z'),entry(3,'External Convoy','2026-11-02','2026-11-02T03:00:00Z')]);assert.equal(r.warnings.filter(w=>w.code==='departure-under-two-hours').length,1);assert.equal(r.warnings.find(w=>w.code==='departure-under-two-hours').minutesApart,60);});
test('operational and Calendar spacing warnings use LATER departure UTC day, including month crossover',()=>{
  const r=evaluate([
    entry('a','Kings Convoy','2027-03-31','2027-03-31T23:30:00Z'),
    entry('b','Partner Convoy','2027-04-01','2027-04-01T00:30:00Z'),
    entry('c','External Convoy','2027-04-01','2027-04-01T02:30:00Z')
  ]);
  const gaps=r.warnings.filter(w=>w.code==='departure-under-two-hours');
  assert.equal(gaps.length,1);
  assert.equal(gaps[0].period,'2027-04-01');
  assert.equal(gaps[0].minutesApart,60);
  assert.equal(r.freeSlotsCertified,false);
  assert.equal(r.historicalApprovalsVerified,false);
});
test('unknown types and missing departure stay visible but never guessed',()=>{const r=evaluate([entry(1,'Legacy Calendar','2026-11-01',null),entry(2,'External Convoy','2026-11-01',null),entry(2,'External Convoy','2026-11-01',null)]);assert.equal(r.counted,1);assert.equal(r.unknownTypes.length,1);assert.equal(r.missingDepartures.length,1);});

test('TruckersMP UTC wall-clock departure is not falsely marked missing', () => {
  const items = [
    entry(37606, 'External Convoy', '2027-03-20', '2027-03-20 16:00:00'),
    entry(38056, 'External Convoy', '2027-03-20', '2027-03-20 17:00:00')
  ];
  const result = evaluate(items);
  assert.equal(result.missingDepartures.length, 0);
  const gap = result.warnings.find(w => w.code === 'departure-under-two-hours');
  assert.ok(gap, 'One-hour gap must be checked instead of skipped');
  assert.equal(gap.minutesApart, 60);
});

test('Convoy planning rejects unclear timezone and invalid date, accepts explicit offsets', () => {
  const items = [
    entry(1,'External Convoy','2027-03-20','2027-03-20 16:00:00'),
    entry(2,'External Convoy','2027-03-20','2027-03-20T18:00:00+01:00'),
    entry(3,'External Convoy','2027-03-20','2027-03-20T18:00:00'),
    entry(4,'External Convoy','2027-03-20','2027-02-31 18:00:00')
  ];
  const result = evaluate(items);
  assert.deepEqual(result.missingDepartures.map(x => x.eventId),['3','4']);
  assert.equal(result.warnings.filter(x => x.code === 'departure-under-two-hours').length, 1);
});

test('TruckersMP API timestamps normalize as explicit UTC without local-time ambiguity', () => {
  const {sandbox} = require('./sandbox.cjs');
  const s = sandbox('convoy-truckersmp-sync.js',{
    env:{DISCORD_BOT_TOKEN:'test-token'},
    files:{'output/convoy-check-results.json':'{"threads":[]}'}
  });
  const normalized = s.run("buildAuthoritativeFields({id:37606,meetup_at:'2027-03-20 15:00:00',start_at:'2027-03-20 16:00:00',departure:{city:'Zürich'},arrive:{city:'Milan'}})");
  assert.equal(normalized.eventDate,'2027-03-20');
  assert.equal(normalized.meetupTime,'15:00 UTC');
  assert.equal(normalized.departureTime,'16:00 UTC');
  assert.equal(normalized.departureAtUtc,'2027-03-20T16:00:00.000Z');
  const offset = s.run("truckersMpUtcInstant('2027-03-20T17:00:00+01:00')");
  assert.equal(offset,'2027-03-20T16:00:00.000Z');
  assert.equal(s.run("truckersMpUtcInstant('2027-02-31 16:00:00')"),null);
  assert.equal(s.run("truckersMpUtcInstant('2027-03-20T16:00:00')"),null);
});


test('public TruckersMP Kings-hosted event resolves missing advisory event type', () => {
  const record = {
    ...entry('38746',null,'2027-03-26','2027-03-26T17:00:00Z'),
    truckersmpSync:{ok:true,authoritative:true},
    truckersmp:{id:38746,hostVtc:'- Kings Logistics -'}
  };
  const result=evaluate([record]);
  assert.equal(result.counted,1);
  assert.equal(result.unknownTypes.length,0);
  assert.equal(result.months['2027-03'].kings,1);
  assert.deepEqual(result.resolvedEventTypes,[{
    threadId:'38746',eventId:'38746',type:'Kings Convoy',
    source:'truckersmp-authoritative-kings-host'
  }]);
});

test('partner/friend distinctions are never guessed from external TruckersMP hosts', () => {
  const hosts=['Unrelated VTC A','Other Organization B','Friendly Community C'];
  const records=hosts.map((host,index)=>({
    ...entry(String(37926+index),null,'2027-03-26','2027-03-26T17:00:00Z'),
    truckersmpSync:{ok:true,authoritative:true},
    truckersmp:{id:37926+index,hostVtc:host}
  }));
  const result=evaluate(records);
  assert.equal(result.counted,0);
  assert.equal(result.resolvedEventTypes.length,0);
  assert.equal(result.unknownTypes.length,3);
});

test('invalid sync, mismatched event ID, and staff-entered type are never overridden', () => {
  const base={
    ...entry('38746',null,'2027-03-26','2027-03-26T17:00:00Z'),
    truckersmpSync:{ok:true,authoritative:true},
    truckersmp:{id:38746,hostVtc:'Kings Logistics'}
  };
  assert.equal(evaluate([{...base,truckersmpSync:{ok:false,authoritative:false}}]).unknownTypes.length,1);
  assert.equal(evaluate([{...base,truckersmp:{...base.truckersmp,id:999}}]).unknownTypes.length,1);
  const manual={...base,validation:{parsed:{eventType:'External Convoy',eventDate:'2027-03-26',departureAtUtc:'2027-03-26T17:00:00Z'}}};
  const r=evaluate([manual]);
  assert.equal(r.resolvedEventTypes.length,0);
  assert.equal(r.months['2027-03'].external,1);
});


test('unclassified planning events include a public link and staff action, without guessing partnership', () => {
  const record={
    ...entry('37926',null,'2026-10-30','2026-10-30T18:00:00Z'),
    name:'30. October - Unclassified Convoy',
    truckersmpSync:{ok:true,authoritative:true},
    truckersmp:{id:37926,hostVtc:'External Event Organizer'}
  };
  const result=evaluate([record]);
  assert.equal(result.unknownTypes.length,1);
  assert.equal(result.unknownTypes[0].publicEventUrl,'https://truckersmp.com/events/37926');
  assert.equal(result.unknownTypes[0].publicHost,'External Event Organizer');
  assert.match(result.unknownTypes[0].actionRequired,/Event Staff/);
});

test('Partner monthly ceiling is independent from External, Kings have no monthly ceiling',()=>{
  const items=[];
  for(let i=0;i<31;i++)items.push(entry(100+i,'Partner Convoy','2027-01-'+String(i+1).padStart(2,'0'),null));
  for(let i=0;i<33;i++)items.push(entry(200+i,'Kings Convoy','2027-01-'+String(i%28+1).padStart(2,'0'),null));
  const r=evaluate(items);
  assert.equal(r.months['2027-01'].partner,31);
  assert.equal(r.months['2027-01'].external,0);
  assert.equal(r.months['2027-01'].kings,33);
  assert.ok(r.warnings.some(w=>w.code==='partner-month-over-limit'));
  assert.ok(r.warnings.some(w=>w.code==='partner-month-threshold'&&w.threshold===30));
  assert.equal(r.warnings.some(w=>w.code==='external-month-over-limit'),false);
  assert.equal(r.warnings.some(w=>/kings-month|weekly/.test(w.code)),false);
});

test('four Kings Convoys in the same UTC day also trigger the combined 3/day advisory',()=>{
  const rows=Array.from({length:4},(_,i)=>
    entry(500+i,'Kings Convoy','2027-04-08','2027-04-08T'+String(8+i*3).padStart(2,'0')+':00:00Z'));
  const r=evaluate(rows);
  assert.equal(r.days['2027-04-08'].total,4);
  const issue=r.warnings.find(w=>w.code==='total-day-over-limit');
  assert.equal(issue.count,4);
  assert.equal(issue.limit,3);
  assert.equal(r.warnings.some(w=>w.code==='departure-under-two-hours'),false);
});

test('canonical UTC departure overrides a different local display day and month',()=>{
  const r=evaluate([
    entry(610,'Partner Convoy','2027-03-31','2027-03-31T23:30:00-02:00'),
    entry(611,'External Convoy','2027-03-31','2027-04-01T02:00:00Z')
  ]);
  assert.equal(r.months['2027-03'],undefined);
  assert.equal(r.months['2027-04'].partner,1);
  assert.equal(r.months['2027-04'].external,1);
  assert.equal(r.days['2027-04-01'].total,2);
});

test('invalid display dates cannot silently create artificial capacity days',()=>{
  const r=evaluate([
    entry(700,'Partner Convoy','2027-02-31',null),
    entry(701,'External Convoy','2027-01-01',null)
  ]);
  assert.equal(r.months['2027-02'],undefined);
  assert.equal(r.counted,1);
  assert.equal(r.missingDepartures.length,1);
  assert.equal(r.undatedSourceClaims,1);
  assert.equal(r.freeSlotsCertified,false);
});

test('duplicate Event or Forum references are not silently dropped from Staff capacity review',()=>{
  const id='90210', date='2027-04-02';
  const original=entry(id,'Partner Convoy',date,'2027-04-02T16:00:00Z');
  const duplicate={...original,threadId:'123456789012345678',name:'PRIVATE_EVENT_MARKER'};
  const otherDate=entry('90211','External Convoy','2027-04-03','2027-04-03T17:00:00Z');
  const first=evaluate([original,duplicate,otherDate]);
  assert.equal(first.counted,2);
  assert.equal(first.months['2027-04'].partner,1);
  assert.equal(first.sourceUniquenessVerified,false);
  assert.deepEqual(first.duplicateSourceClaims,[{period:date,count:1}]);
  const notice=first.warnings.find(w=>w.code==='duplicate-source-claim');
  assert.equal(notice.period,date);
  assert.equal(notice.count,1);
  assert.equal(first.freeSlotsCertified,false);
  assert.equal(first.historicalApprovalsVerified,false);
  assert.ok(!JSON.stringify(first.duplicateSourceClaims).includes('PRIVATE_EVENT_MARKER'));
  assert.ok(!JSON.stringify(first.duplicateSourceClaims).includes('123456789012345678'));
  const healthy=evaluate([original,otherDate]);
  assert.equal(healthy.sourceUniquenessVerified,true);
  assert.deepEqual(healthy.duplicateSourceClaims,[]);
  assert.equal(healthy.warnings.some(w=>w.code==='duplicate-source-claim'),false);
});

test('separate unidentifiable Event records cannot silently collapse into one source claim',()=>{
  const date='2027-04-09', privateMarker='PRIVATE_EVENT_MARKER';
  const base={name:privateMarker,eventDate:date,eventType:'External Convoy',
    departureAtUtc:'2027-04-09T12:00:00Z'};
  const identified=entry(8123,'Partner Convoy',date,'2027-04-09T16:00:00Z');
  const value=evaluate([base,{...base,name:'Another private event'},identified]);
  assert.equal(value.counted,1);
  assert.equal(value.months['2027-04'].external,0);
  assert.equal(value.months['2027-04'].partner,1);
  assert.deepEqual(value.duplicateSourceClaims,[]);
  assert.deepEqual(value.unidentifiedSourceClaims,[{period:date,count:2}]);
  assert.equal(value.sourceUniquenessVerified,false);
  const warning=value.warnings.find(w=>w.code==='unidentified-source-claim');
  assert.equal(warning.period,date);
  assert.equal(warning.count,2);
  assert.equal(value.freeSlotsCertified,false);
  assert.equal(value.historicalApprovalsVerified,false);
  assert.ok(!JSON.stringify(value.unidentifiedSourceClaims).includes(privateMarker));
  assert.ok(!JSON.stringify(warning).includes(privateMarker));
});


test('30 Partner and 30 External in one UTC month are allowed; weekend and weekday daily caps stay identical',()=>{
 const rows=[];
 for(let day=1;day<=30;day++){
   const date='2027-05-'+String(day).padStart(2,'0');
   rows.push(entry(10000+day,'Partner Convoy',date,date+'T11:00:00Z'));
   rows.push(entry(20000+day,'External Convoy',date,date+'T15:00:00Z'));
 }
 // 1 May 2027 is Saturday and 3 May 2027 is Monday.
 assert.equal(new Date('2027-05-01T00:00:00Z').getUTCDay(),6);
 assert.equal(new Date('2027-05-03T00:00:00Z').getUTCDay(),1);
 for(const day of ['2027-05-01','2027-05-03']){
   rows.push(entry(day+'-a','Kings Convoy',day,day+'T18:00:00Z'));
   rows.push(entry(day+'-b','Kings Convoy',day,day+'T22:00:00Z'));
 }
 const r=evaluate(rows);
 assert.equal(r.months['2027-05'].partner,30);
 assert.equal(r.months['2027-05'].external,30);
 assert.equal(r.months['2027-05'].kings,4);
 assert.ok(r.warnings.some(w=>w.code==='partner-month-threshold'&&w.threshold===30));
 assert.ok(r.warnings.some(w=>w.code==='external-month-threshold'&&w.threshold===30));
 assert.equal(r.warnings.some(w=>/month-over-limit/.test(w.code)),false);
 for(const day of ['2027-05-01','2027-05-03']){
   assert.equal(r.days[day].total,4);
   assert.ok(r.warnings.some(w=>w.code==='total-day-over-limit'&&w.period===day&&w.limit===3));
 }
 assert.equal(r.warnings.some(w=>/week|weekend/i.test(w.code)),false);
 assert.equal(r.freeSlotsCertified,false);
 assert.equal(r.historicalApprovalsVerified,false);
});

test('undated original Event source claims remain visible to private Staff triage',()=>{
  const rows=[
    entry(9001,'External Convoy','2027-02-31',null),
    entry(9002,'Partner Convoy','',null),
    entry(9003,'Kings Convoy','2027-04-09','2027-04-09T10:00:00Z')
  ];
  const result=evaluate(rows);
  assert.equal(result.undatedSourceClaims,2);
  assert.equal(result.counted,1);
  assert.equal(result.months['2027-02'],undefined);
  assert.equal(result.months['2027-04'].kings,1);
  assert.equal(result.freeSlotsCertified,false);
  const {sourceTriageNotices}=require('../convoy-planning-alerts');
  const notices=sourceTriageNotices(result,'2027-04-09T08:00:00Z');
  assert.equal(notices.length,1);
  assert.equal(notices[0].undatedSourceClaims,2);
  assert.equal(notices[0].period,'2027-04-09');
  assert.ok(!JSON.stringify(notices).includes('9001'));
  assert.ok(!JSON.stringify(notices).includes('9002'));
});


test('third combined UTC convoy triggers pre-limit Staff warning, before a fourth exists',()=>{
  const records=[
    entry(1,'Kings Convoy','2027-05-10','2027-05-10T10:00:00Z'),
    entry(2,'Partner Convoy','2027-05-10','2027-05-10T14:00:00Z'),
    entry(3,'External Convoy','2027-05-10','2027-05-10T18:00:00Z')
  ];
  const p=evaluate(records);
  assert.equal(p.days['2027-05-10'].total,3);
  assert.ok(p.warnings.some(w=>w.code==='total-day-threshold'&&w.count===3&&w.limit===3));
  assert.equal(p.warnings.some(w=>w.code==='total-day-over-limit'),false);
  assert.equal(evaluate(records.slice(0,2)).warnings.some(w=>w.code==='total-day-threshold'),false);
  const tooMany=evaluate([...records,entry(4,'Kings Convoy','2027-05-10','2027-05-10T22:00:00Z')]);
  assert.ok(tooMany.warnings.some(w=>w.code==='total-day-over-limit'));
  assert.ok(tooMany.warnings.some(w=>w.code==='total-day-threshold'));
});

test('pre-approval capacity preview includes candidate and never authorizes a booking',()=>{
  const {reviewCandidate}=require('../convoy-planning-limits');
  const records=[
    entry(1,'Kings Convoy','2027-05-10','2027-05-10T10:00:00Z'),
    entry(2,'Partner Convoy','2027-05-10','2027-05-10T14:00:00Z'),
    entry(3,'External Convoy','2027-05-10','2027-05-10T18:00:00Z','Ready for Approval')
  ];
  const v=reviewCandidate(records,records[2]);
  assert.equal(v.status,'STAFF_REVIEW_REQUIRED');
  assert.equal(v.utcDay,'2027-05-10');
  assert.equal(v.dailySourceClaims,3);
  assert.equal(v.dailyClaimHeadroom,0);
  assert.equal(v.monthlySourceClaims,1);
  assert.equal(v.monthlyClaimHeadroom,29);
  assert.ok(v.reasonCodes.includes('DAILY_LIMIT_REACHED'));
  assert.equal(v.freeSlotsCertified,false);
  assert.equal(v.approvalGranted,false);
  assert.equal(reviewCandidate(records,{...records[2]}).status,'SOURCE_UNVERIFIED');
  assert.equal(reviewCandidate(records,records[1]).status,'SOURCE_UNVERIFIED');
});

test('pre-approval preview warns about under-two-hour gaps and unknown source claims',()=>{
  const {reviewCandidate}=require('../convoy-planning-limits');
  const candidate=entry(11,'Partner Convoy','2027-08-01','2027-08-01T22:30:00Z','Ready for Approval');
  const rows=[
    entry(10,'Kings Convoy','2027-08-01','2027-08-01T23:30:00Z'),
    candidate,
    {...entry(12,'External Convoy','2027-08-01',null),eventType:'Unknown',
      validation:{parsed:{eventType:'Unknown',eventDate:'2027-08-01'}}}
  ];
  const result=reviewCandidate(rows,candidate);
  assert.equal(result.status,'STAFF_REVIEW_REQUIRED');
  assert.ok(result.reasonCodes.includes('DEPARTURE_UNDER_120_MINUTES'));
  assert.ok(result.reasonCodes.includes('SOURCE_REVIEW_REQUIRED'));
  assert.equal(result.dailySourceClaims,3);
  assert.equal(result.dailyClaimHeadroom,null);
  assert.equal(result.monthlyClaimHeadroom,null);
  assert.equal(result.freeSlotsCertified,false);
});

test('pre-approval monthly headroom is unverified when a different day in that UTC month has an unknown type',()=>{
  const {reviewCandidate}=require('../convoy-planning-limits');
  const candidate=entry(101,'Partner Convoy','2027-08-03','2027-08-03T18:00:00Z','Ready for Approval');
  const other={...entry(102,'External Convoy','2027-08-20','2027-08-20T18:00:00Z'),eventType:'Unknown',
    validation:{parsed:{eventType:'Unknown',eventDate:'2027-08-20',departureAtUtc:'2027-08-20T18:00:00Z'}}};
  const v=reviewCandidate([candidate,other],candidate);
  assert.equal(v.status,'STAFF_REVIEW_REQUIRED');
  assert.equal(v.dailyArithmeticComplete,true);
  assert.equal(v.monthlyArithmeticComplete,false);
  assert.ok(v.reasonCodes.includes('SOURCE_REVIEW_REQUIRED'));
  assert.equal(v.freeSlotsCertified,false);
  assert.equal(v.approvalGranted,false);
  const next={...other,departureAtUtc:'2027-09-20T18:00:00Z',
    validation:{parsed:{eventType:'Unknown',eventDate:'2027-09-20',departureAtUtc:'2027-09-20T18:00:00Z'}}};
  const complete=reviewCandidate([candidate,next],candidate);
  assert.equal(complete.monthlyArithmeticComplete,true);
  assert.equal(complete.status,'PLANNING_ADVISORY');
  assert.equal(complete.freeSlotsCertified,false);
});

test('strict UTC departure rejects rollover, ambiguous and conflicting instants',()=>{
 const {verifiedUtcInstant,departureFromRecord}=require('../convoy-time-utils');
 for(const bad of ['2027-02-31T18:00:00Z','2027-02-29T18:00:00+01:00','2027-03-20T24:00:00Z','2027-03-20T16:00:00+14:01','2027-03-20T16:00:00','March 20 2027 16:00 Z'])assert.equal(verifiedUtcInstant(bad),null,bad);
 assert.equal(verifiedUtcInstant('2028-02-29T23:59:59-02:00'),Date.parse('2028-03-01T01:59:59Z'));
 const one=entry(1,'Kings Convoy','2027-03-20','2027-03-20T16:00:00Z');
 assert.equal(departureFromRecord({...one,departureAtUtc:'2027-03-20T17:00:00+01:00'}),Date.parse('2027-03-20T16:00:00Z'));
 assert.equal(departureFromRecord({...one,departureAtUtc:'2027-03-20T18:00:00Z'}),null);
 assert.equal(evaluate([{...one,departureAtUtc:'2027-03-20T18:00:00Z'}]).missingDepartures.length,1);
});
test('linked identities are reconciled independently of input order; conflicts are withheld',()=>{
 const a=entry(1,'Kings Convoy','2027-03-20','2027-03-20T16:00:00Z');
 const b={...a,eventId:'2'};
 const c={...b,threadId:'3'};
 const d={...a,status:'Cancelled'};
 for(const rows of [[a,b,c],[c,b,a],[a,d],[d,a],[a,{...a,validation:{parsed:{eventType:'Partner Convoy',eventDate:'2027-03-21',departureAtUtc:'2027-03-21T16:00:00Z'}}}]]){
   const r=evaluate(rows,{includeUnclassified:true});
   assert.equal(r.counted,0);assert.equal(r.sourceUniquenessVerified,false);assert.equal(r.freeSlotsCertified,false);assert.ok(r.duplicateSourceClaims.length);
 }
 assert.equal(evaluate([d,{...d}]).counted,0);
 const candidate={...a,status:'Ready for Approval'};
 assert.equal(require('../convoy-planning-limits').reviewCandidate([candidate,b],candidate).status,'SOURCE_UNVERIFIED');
});
test('unclassified verified departure counts towards combined daily and spacing ceilings',()=>{
 const r=evaluate([
   entry(1,'Kings Convoy','2027-03-20','2027-03-20T16:00:00Z'),
   entry(2,null,'2027-03-20','2027-03-20T17:59:59Z'),
   entry(3,'External Convoy','2027-03-20','2027-03-20T20:00:00Z'),
   entry(4,'Partner Convoy','2027-03-20','2027-03-20T22:00:00Z','Cancelled')
 ],{includeUnclassified:true});
 assert.equal(r.days['2027-03-20'].total,3);assert.equal(r.days['2027-03-20'].unclassified,1);
 assert.equal(r.months['2027-03'].partner,0);
 assert.equal(r.warnings.find(w=>w.code==='departure-under-two-hours').minutesApart,119);
 assert.equal(r.warnings.filter(w=>w.code==='departure-under-two-hours').length,1);
 assert.ok(r.warnings.some(w=>w.code==='total-day-threshold'));
});
test('missing departure at UTC month edge prevents numeric headroom on adjacent day',()=>{
 const candidate=entry(1,'Partner Convoy','2027-04-01','2027-04-01T18:00:00Z','Ready for Approval');
 const r=require('../convoy-planning-limits').reviewCandidate([candidate,entry(2,'External Convoy','2027-03-31',null)],candidate);
 assert.equal(r.dailyClaimHeadroom,null);assert.equal(r.monthlyClaimHeadroom,null);
});
