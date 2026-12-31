const test = require('node:test');
const assert = require('node:assert/strict');
const {sandbox} = require('./sandbox.cjs');
const {makeCalendarProof,READY}=require('../convoy-generation');
const guild='1114967437788577792', channel='1550619865805754378', bot='123456789012345678', id='123456789012345679';
const timestamp=new Date().toISOString();
const now=Date.parse(timestamp);
const future=new Date(now+86400000).toISOString();
const day=future.slice(0,10);
const event=(extra={})=>({threadId:'100',eventId:'200',name:'Registered event',status:'Scheduled',eventDate:day,eventUnix:Math.floor(Date.parse(future)/1000),eventTimeValid:true,departureAtUtc:future,confirmedKingsSlot:false,...extra});
const fixture=(extra={})=>({generatedAt:timestamp,guildId:guild,sourceVerification:{generatedAt:timestamp,finalizedAt:timestamp,complete:true},overall:{convoyReadErrors:0,centerWithoutRegistration:1},registeredConvoys:[event()],displayPlanning:{version:2,includesUnclassified:true,sourceClaimsOnly:true,freeSlotsCertified:false,sourceUniquenessVerified:true,undatedSourceClaims:0,unknownTypes:[],missingDepartures:[],warnings:[],limits:{dailyTotal:3,partnerMonthly:30,externalMonthly:30,kingsMonthly:null,separationMinutes:120}},...extra});
const calendar=f=>({status:READY,readOnly:true,privateDetailsPublished:false,freeSlotsCertified:false,approvedEvents:0,bookingsCreated:0,proof:makeCalendarProof(f,now)});
const setup=(f,transport)=>sandbox('convoy-overview-discord.js',{files:{'output/convoy-overview.json':JSON.stringify(f),'output/convoy-calendar-proof.json':JSON.stringify(calendar(f))},fetch:transport});
test('registered projection includes pending slots, cancels and UTC month; withholds duplicate identities and invalid dates',()=>{
  const f=fixture({registeredConvoys:[event(),event({threadId:'101',eventId:'201',status:'Cancelled'}),event({threadId:'102',eventId:'202',status:'Needs Information',departureAtUtc:null,eventTimeValid:false}),event({threadId:'103',eventId:'203'}),event({threadId:'104',eventId:'203'}),event({threadId:'105',eventId:'205',eventDate:'2026-02-31',departureAtUtc:null,eventTimeValid:false})]});
  const s=setup(f);s.context.f=f;
  const v=s.run('registeredView(f)');
  assert.equal(v.month.countedConvoys+v.followingStats.countedConvoys,3);
  assert.equal(v.month.cancelled+v.followingStats.cancelled,1);
  assert.equal(v.upcoming.length,2);assert.equal(v.next.eventId,'200');
  assert.equal(v.withheld,2);assert.equal(v.undated,1);assert.equal(v.missing,2);
  assert.match(s.run('buildMessage(f)'),/Registered/);
});
test('large fields and lists keep required sections within the Discord limit',()=>{
  const rows=Array.from({length:25},(_,i)=>event({threadId:String(1000+i),eventId:String(2000+i),name:'A'.repeat(200),organizer:'B'.repeat(200),eventType:'C'.repeat(200),server:'D'.repeat(200),meetingPoint:'E'.repeat(200),route:'F'.repeat(200),kingsSlot:'G'.repeat(200),slotImageMessageUrl:'https://discord.com/channels/1114967437788577792/123456789012345678/123456789012345678'}));
  const participationPlan={month:timestamp.slice(0,7),currentMonth:4,nextMonth:20,laterMonths:1,undated:0,pendingEventLink:2,total:25};
  const f=fixture({registeredConvoys:rows,managementParticipationPlan:participationPlan});const s=setup(f);s.context.f=f;
  const msg=s.run('brandMessageContent(buildMessage(f))');
  assert.ok(msg.length<=1950); for(const key of ['Registered','Next scheduled convoy','Upcoming','Info pending','Kings Slot','Point:','Route:'])assert.ok(msg.includes(key),key);
  assert.match(msg,/Kings plan \(non-cancelled\): \*\*25\*\* · current 4 · next 20 · later 1/);
  assert.doesNotMatch(msg,/No upcoming convoys scheduled/);
});
function mock(f,{duplicate=false,missing=false,webhook=false,wrongReadback=false}={}){
  let stored={id,channel_id:channel,author:{id:bot,bot:true},content:'👑 **Kings Logistics | Convoy Overview**\nOld content',...(webhook?{webhook_id:'999'}:{})};
  const s=setup(f,(url,opts)=>{
    const u=new URL(url),p=u.pathname.replace('/api/v10',''),method=opts.method||'GET';
    let body;
    if(p==='/users/@me')body={id:bot,bot:true};
    else if(p==='/channels/'+channel)body={id:channel,guild_id:guild,type:0};
    else if(p.endsWith('/messages'))body=missing?[]:duplicate?[stored,{...stored,id:'123456789012345680'}]:[stored];
    else if(p.endsWith('/messages/'+id)&&method==='PATCH'){stored={...stored,content:JSON.parse(opts.body).content};body=stored;if(wrongReadback)stored={...stored,content:'changed'};}
    else if(p.endsWith('/messages/'+id))body=stored;
    else throw Error('Unexpected request');
    return new Response(JSON.stringify(body),{status:200});
  });return s;
}
test('only existing bot message gets PATCH and exact readback',async()=>{
  const s=mock(fixture());await s.run('main()');
  assert.deepEqual(s.calls.filter(c=>c.options.method==='PATCH').length,1);
  assert.equal(s.calls.at(-1).options.method,'GET');
  const receipt=JSON.parse(s.files.get('output/convoy-shared-generation.json'));
  assert.equal(receipt.status,'CONVOY_SHARED_GENERATION_VERIFIED');
  assert.equal(receipt.overviewReadbackVerified,true);
  assert.equal(receipt.sourceAt,timestamp);
  assert.equal(Object.hasOwn(receipt,'overviewDigest'),false);
  assert.doesNotMatch(JSON.stringify(receipt),/Registered event|threadId|eventId/);
});
for(const mode of ['duplicate','missing','webhook','wrongReadback'])test('fails closed: '+mode,async()=>{
  const s=mock(fixture(),{[mode]:true});await assert.rejects(s.run('main()'));
  assert.ok(!s.calls.some(c=>['POST','DELETE'].includes(c.options.method)));
  assert.equal(s.calls.filter(c=>c.options.method==='PATCH').length,mode==='wrongReadback'?1:0);
});
test('stale or incomplete source does not contact Discord',async()=>{
  for(const sourceVerification of [{complete:false},{complete:true,generatedAt:'2020-01-01T00:00:00Z',finalizedAt:timestamp}]){
    const s=mock(fixture({sourceVerification}));await assert.rejects(s.run('main()'));assert.equal(s.calls.length,0);
  }
});

test('missing, unsuccessful, or changed calendar proof blocks ALL Discord requests',async()=>{
 for(const mode of ['missing','failed','different-generation']){
  const s=mock(fixture());
  if(mode==='missing')s.files.delete('output/convoy-calendar-proof.json');
  if(mode==='failed')s.files.set('output/convoy-calendar-proof.json',JSON.stringify({status:'CALENDAR_UNVERIFIED'}));
  if(mode==='different-generation'){
    const d=JSON.parse(s.files.get('output/convoy-overview.json'));
    d.registeredConvoys[0].name='Unexpected different event';
    s.files.set('output/convoy-overview.json',JSON.stringify(d));
  }
  await assert.rejects(s.run('main()'));assert.equal(s.calls.length,0);
  assert.equal(s.files.has('output/convoy-shared-generation.json'),false);
 }
});


test('management inventory shows real unlinked drafts in the upcoming overview, but not as the next confirmed scheduled event',()=>{
 const linked=event();
 const unlinked=event({threadId:'101',eventId:null,status:'Scheduled',name:'Unlinked draft',departureAtUtc:future});
 const f=fixture({registeredConvoys:[linked],managementConvoys:[linked,unlinked]});
 const s=setup(f);s.context.f=f;
 const v=s.run('registeredView(f)');
 assert.equal(v.month.countedConvoys+v.followingStats.countedConvoys,2);
 assert.equal(v.upcoming.length,2);
 assert.equal(v.next.eventId,'200');
 assert.ok(v.missing>=1);assert.match(s.run('buildMessage(f)'),/Unlinked draft/);
});

test('unlinked or time-unverified scheduled management entries remain visible but are labelled pending',()=>{
 const pending=event({threadId:'101',eventId:null,status:'Scheduled',name:'Unlinked draft'});
 const unverified=event({threadId:'102',eventId:'202',departureAtUtc:null,eventTimeValid:false,name:'Unverified time'});
 const f=fixture({registeredConvoys:[event()],managementConvoys:[event(),pending,unverified]});
 const s=setup(f);s.context.f=f;s.context.pending=pending;s.context.unverified=unverified;
 assert.equal(s.run('registeredView(f).upcoming.length'),3);
 assert.match(s.run('compactUpcoming(pending)'),/Unlinked draft\*\* · Pending/);
 assert.match(s.run('compactUpcoming(unverified)'),/Unverified time\*\* · Pending/);
 assert.match(s.run('buildMessage(f)'),/5-min target \(GitHub may delay\)/);
});
