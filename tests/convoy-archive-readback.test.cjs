'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');
const guild='1114967437788577792',forum='1550619824005062697',threadId='1550619824005062101',tag='1550619824005062102',other='1550619824005062103';
function fixture({stale=false,wrongForum=false,changedTag=false,noReadback=false}={}){
 const thread={id:threadId,guild_id:guild,parent_id:wrongForum?'1550619824005062999':forum,applied_tags:[changedTag?other:tag],thread_metadata:{archived:false,locked:false}};
 const generatedAt=new Date(Date.now()-(stale?3600000:1000)).toISOString();
 const report={guildId:guild,forumId:forum,generatedAt,finalization:{finalizedAt:generatedAt},forum:{statusTagsAvailable:{Completed:{id:tag},Scheduled:{id:other}}},threads:[{threadId,name:'synthetic test fixture',status:'Completed',testThread:false,eventTimeValid:true,eventUnix:Math.floor(Date.now()/1000)-96*3600}]};
 return sandbox('convoy-archive.js',{files:{'output/convoy-check-results.json':JSON.stringify(report)},fetch:async(url,opts)=>{
  assert.ok(url.endsWith('/channels/'+threadId));
  if(opts.method==='PATCH'){assert.deepEqual(JSON.parse(opts.body),{archived:true});if(!noReadback)thread.thread_metadata.archived=true;}
  else assert.equal(opts.method,'GET');
  return Response.json(thread);
 }});
}
test('non-destructive archive requires actual persisted Discord thread readback',async()=>{
 const x=fixture();await x.run('main()');assert.equal(x.process.exitCode,0);
 assert.deepEqual(x.calls.map(c=>c.options.method),['GET','PATCH','GET']);
 const bad=fixture({noReadback:true});await bad.run('main()');assert.equal(bad.process.exitCode,1);
});
test('archive refuses stale source, wrong forum or changed final-status tag without writing',async()=>{
 const stale=fixture({stale:true});await assert.rejects(stale.run('main()'),/stale/);assert.equal(stale.calls.length,0);
 for(const opts of [{wrongForum:true},{changedTag:true}]){
  const x=fixture(opts);await x.run('main()');assert.equal(x.process.exitCode,1);assert.deepEqual(x.calls.map(c=>c.options.method),['GET']);
 }
});
