const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');

function preview(overrides={}){
  const planning={
    version:2,mode:'advisory-only',sourceClaimsOnly:true,
    freeSlotsCertified:false,sourceUniquenessVerified:true,
    limits:{dailyTotal:3,partnerMonthly:30,externalMonthly:30,
      kingsMonthly:null,separationMinutes:120},
    months:{'2026-11':{kings:1,partner:1,external:1}},
    days:{'2026-11-30':{total:3,kings:1,partner:1,external:1}},
    warnings:[
      {code:'total-day-threshold',period:'2026-11-30',count:3,limit:3},
      {code:'total-day-over-limit',period:'2026-11-30',count:4,limit:3}
    ],
    unknownTypes:[
      {date:'2026-11-29',name:'DO_NOT_ECHO_PRIVATE_MARKER'},
      {date:'2027-03-24',threadId:'PRIVATE_FORUM_ID'},
      {date:'2027-10-31',publicHost:'PRIVATE_ORGANIZER'},
      {date:'2027-11-01'}
    ],
    missingDepartures:[],undatedSourceClaims:2,
    ...overrides
  };
  const data={generatedAt:'2026-11-30T12:00:00.000Z',
    overall:{},months:{},countedConvoys:[],registeredConvoys:[],
    planning};
  const s=sandbox('convoy-overview-discord.js',{
    files:{'output/convoy-overview.json':JSON.stringify(data)},
    env:{DISCORD_BOT_TOKEN:'test-only'}
  });
  return s.run('buildMessage('+JSON.stringify(data)+')');
}

test('Overview shows real future unclassified backlog and undated claims without private details',()=>{
  const message=preview();
  assert.ok(message.includes('Manual Event-type reviews: **2** future'));
  assert.ok(message.includes('**1** older'));
  assert.ok(message.includes('**2** undated originals'));
  assert.ok(message.includes('Remaining headroom UNVERIFIED'));
  assert.doesNotMatch(message,/PRIVATE_FORUM_ID|PRIVATE_ORGANIZER|DO_NOT_ECHO_PRIVATE_MARKER/);
  assert.ok(message.includes('no booking approval'));
  assert.ok(message.length<=1950);
});

test('Overview counts the same 3/3 and 4/3 warning day once',()=>{
  const message=preview();
  assert.ok(message.includes('Daily combined cap reviews **1** (3/3 or over limit)'));
  const withSecondDate=preview({warnings:[
    {code:'total-day-threshold',period:'2026-11-30',count:3,limit:3},
    {code:'total-day-over-limit',period:'2026-11-30',count:4,limit:3},
    {code:'total-day-threshold',period:'2026-11-17',count:3,limit:3}
  ]});
  assert.ok(withSecondDate.includes('Daily combined cap reviews **2**'));
});

test('Overview refuses to show a fabricated zero backlog if unknown source array is absent',()=>{
  const message=preview({unknownTypes:null,undatedSourceClaims:null});
  assert.ok(message.includes('Event-type review backlog UNVERIFIED'));
  assert.ok(!message.includes('Manual Event-type reviews:'));
});

test('Legacy projection recovers only a matching original TMP departure instant, never meeting time',()=>{
  const sb=sandbox('convoy-overview.js',{files:{'output/convoy-check-results.json':'{}'}});
  const valid={departureUnix:Math.floor(Date.parse('2026-10-24T18:00:00Z')/1000),
    truckersmp:{startAtUtc:'2026-10-24 18:00:00'}};
  const get=row=>sb.run('legacyDepartureUtc('+JSON.stringify(row)+')');
  assert.equal(get(valid),'2026-10-24T18:00:00.000Z');
  assert.equal(get({...valid,truckersmp:{startAtUtc:'2026-10-24T18:00:00.000Z'}}),'2026-10-24T18:00:00.000Z');
  assert.equal(get({...valid,departureUnix:valid.departureUnix+60}),null);
  assert.equal(get({...valid,truckersmp:{startAtUtc:'2026-02-30 18:00:00'}}),null);
  assert.equal(get({eventUnix:valid.departureUnix,eventDate:'2026-10-24'}),null);
  assert.equal(get({departureUnix:valid.departureUnix}),null);
  assert.equal(get({departureAtUtc:'2026-10-24T18:00:00Z'}),'2026-10-24T18:00:00Z');
});
