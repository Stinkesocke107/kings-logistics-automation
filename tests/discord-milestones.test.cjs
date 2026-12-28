'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const S=require('../discord-milestone-state');
const {project,payload,isExact,deliver,recover,requiresDelivery}=require('../milestones');
const a='2026-12-28T07:00:00.000Z',b='2026-12-28T07:05:00.000Z',c='2026-12-28T07:10:00.000Z';
const old={version:2,memberCountAtLastUpdate:110,reachedMilestones:[]};
const snap=(at,community=599,drivers=99)=>({at,registerAt:at,community,drivers,trials:2,bots:12});
const initial=()=>S.initialize(old,snap(a));
const id='123456789012345678',channel='123456789012345679',webhook='123456789012345680',newsRole='123456789012345681';
const dest={url:'https://discord.com/api/webhooks/'+webhook+'/test',channel,webhook};
const claimed=()=>S.transition(initial(),snap(b,600,100),'100:1');
const message=()=>({...payload('community',600,newsRole),id,channel_id:channel,webhook_id:webhook,timestamp:c,attachments:[],components:[]});
test('migration preserves historical TMP state but does not publish reached baselines; independent endless steps',()=>{
 const s=S.initialize(old,snap(a,950,151));
 assert.deepEqual(s.legacyTruckersMP,old);
 assert.equal(s.pending,null);
 assert.deepEqual(s.reached.map(x=>S.key(x.cohort,x.threshold)),['community:600','community:700','community:800','community:900','drivers:100','drivers:150']);
 assert.ok(s.reached.every(x=>x.status==='baseline'));
 assert.equal(S.nextThreshold('community',1000),1100);assert.equal(S.nextThreshold('drivers',100),150);
 assert.match(S.progressText(s,Date.parse(a)),/950\/1000.*151\/200/);
});
test('a durable claim is unique, one cohort per run; no repeat on active or falling count',()=>{
 const q=claimed();assert.equal(q.pending.cohort,'community');assert.equal(q.pending.threshold,600);
 const other=S.transition(q,snap(c,600,100),'101:1');assert.equal(other.pending.claim,'100:1');
 const confirmed=S.acknowledge(q,id,c);
 const ready=S.transition(confirmed,snap(c,599,100),'101:1');assert.equal(ready.pending.cohort,'drivers');assert.equal(ready.pending.threshold,100);
 assert.throws(()=>S.transition(initial(),snap(b,200,99),'102:1'),/implausibly/);
 assert.equal(S.readProgress(confirmed,Date.parse(a)).community,599);
});
test('partial, inconsistent, future, stale and corrupt sources fail closed',()=>{
 assert.throws(()=>S.initialize({...old,reachedMilestones:[150,150]},snap(a)));
 assert.throws(()=>S.validateSnapshot({...snap(a),registerAt:new Date(Date.parse(a)-4*3600000).toISOString()}));
 assert.throws(()=>S.validateSnapshot({...snap(a),community:5}));
 assert.throws(()=>S.validateState({...initial(),recent:[snap(b)]}));
 assert.equal(S.readProgress(initial(),Date.parse(a)+4*3600000),null);
});
test('roster separates humans, overlapping Driver/Trial and bots; rejects missing register evidence',()=>{
 const d='1204836048845410405',t='123456789012345684';
 const roles=[{id:d,name:'Kings Driver'},{id:t,name:'Kings Trial'}];
 const members=[{user:{id},roles:[d,t]},{user:{id:channel},roles:[t]},{user:{id:webhook,bot:true},roles:[d]},{user:{id:newsRole},roles:[]}];
 const summary={version:4,source:'discord-kings-driver-role',loaRetired:true,currentDrivers:1,trialOnly:1,registeredKingsDates:1,unregisteredDrivers:0,updatedAt:a};
 assert.deepEqual(project({roles,members,summary,at:a}),{at:a,registerAt:a,community:3,drivers:1,trials:1,bots:1});
 assert.throws(()=>project({roles,members,summary:{...summary,registeredKingsDates:0},at:a}));
 assert.throws(()=>project({roles,members:[...members,members[0]],summary,at:a}));
});
test('exact owned public card; one POST and independent message readback, no POST for stale or unrelated run',async()=>{
 const q=claimed(),m=message();let posts=0;
 const options={get:async()=>m,transport:async()=>{posts++;return new Response(JSON.stringify(m),{status:200});},dest,newsRole,claim:'100:1',verifyLive:async()=>snap(b,600,100)};
 assert.ok(isExact(m,{...dest,cohort:'community',n:600,newsRole}));
 assert.equal(isExact({...m,webhook_id:id},{...dest,cohort:'community',n:600,newsRole}),false);
 const s=await deliver(q,options);assert.equal(posts,1);assert.equal(s.pending,null);assert.equal(s.reached.at(-1).messageId,id);
 await assert.rejects(deliver(q,{...options,claim:'100:2'}));await assert.rejects(deliver(q,{...options,verifyLive:async()=>snap(b,599,100)}));assert.equal(posts,1);
});
test('ambiguous prior claim recovered GET-only; missing/unowned or duplicate receipt refuses',async()=>{
 const m=message(),q=claimed(),opts={...dest,newsRole,get:async route=>route.includes('?')?[m]:m};
 const recovered=await recover(q,opts);assert.equal(recovered.reached.at(-1).messageId,id);
 await assert.rejects(recover(q,{...opts,get:async()=>[]}),/no unique/);
 await assert.rejects(recover(q,{...opts,get:async()=>[{...m,webhook_id:id}]}),/conflicting/);
});

test('no-event persisted state skips the entire delivery network phase; wrong run cannot send',()=>{
 assert.equal(requiresDelivery(initial(),'100:1'),false);
 assert.equal(requiresDelivery(claimed(),'100:1'),true);
 assert.throws(()=>requiresDelivery(claimed(),'100:2'),/Prior pending claim/);
});
