'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {resolveIdentity,assertSameSource,assertTruckersMpIdentity}=require('../convoy-center-source');
const {sandbox}=require('./sandbox.cjs');
const fs=require('node:fs'),path=require('node:path');
const G='1114967437788577792',F='1550619824005062697',T='1550619824005062101',role='1114967608920395866';
const id=n=>String(BigInt(T)+BigInt(n));
const message=(n,content,options={})=>({id:id(n),author:{id:'human'},content,timestamp:new Date(Date.now()+n).toISOString(),...options});
const starter=()=>message(0,'TruckersMP Event: https://truckersmp.com/events/42\nEvent Type: Partner Convoy\nResponsible Staff: <@123456789012345678>\nKings Slot: Confirmed Slot #5\nMeeting Point: Berlin',{attachments:[{id:'51',filename:'slot.png',content_type:'image/png',url:'https://cdn.discordapp.com/attachments/slot.png'}]});
const approved=n=>message(n,'Approved',{member:{roles:[role]}});
test('starter identity is stable against unrelated conversational links; only authorized explicit replacement changes the ID',async()=>{
 const original=starter(),incidental=message(1,'See also https://truckersmp.com/events/99');
 const r=await resolveIdentity([incidental,original],T);assert.equal(r.eventId,'42');
 const correction=message(2,'TruckersMP Event Link: https://truckersmp.com/events/84');
 const rejected=await resolveIdentity([original,incidental,correction],T);assert.equal(rejected.identityStatus,'conflict');assert.equal(rejected.eventId,null);
 const accepted=await resolveIdentity([correction,incidental,original],T,async m=>m.id===correction.id);
 assert.equal(accepted.eventId,'84');assert.equal(accepted.correctionMessageId,correction.id);
 const multi=await resolveIdentity([message(0,'https://truckersmp.com/events/42\nhttps://truckersmp.com/events/84')],T);
 assert.equal(multi.identityStatus,'conflict');
});
test('same snapshot ignores bot status posts and rotating image URLs, rejects human edits or lost attachments',async()=>{
 const a=starter(),r=await resolveIdentity([a],T),item={threadId:T,eventId:'42',centerSource:r};
 const reissued={...a,attachments:[{...a.attachments[0],url:'https://cdn.discordapp.com/attachments/slot.png?new-signature'}]};
 assert.equal(assertSameSource(item,[reissued,message(3,'Bot status',{author:{id:'bot',bot:true}})]),r);
 assert.throws(()=>assertSameSource(item,[{...a,content:a.content+'\nNotes: changed'}]),/SOURCE_CHANGED/);
 assert.throws(()=>assertSameSource(item,[{...a,attachments:[]}]),/SOURCE_CHANGED/);
 assert.throws(()=>assertTruckersMpIdentity({id:99},'42'),/IDENTITY_MISMATCH/);
 assert.throws(()=>assertTruckersMpIdentity({name:'no identifier'},'42'),/IDENTITY_MISMATCH/);
});
function fixture({count=0,returnedId=42,correction=false}={}){
 const thread={id:T,guild_id:G,parent_id:F,name:'Private original test event',applied_tags:[],thread_metadata:{archived:false,locked:false}};
 const tags=['Scheduled','Completed','Cancelled','Needs Information','Ready for Approval'].map((name,i)=>({id:String(300+i),name}));
 const messages=[starter(),approved(1)];
 if(correction)messages.push(message(2,'TruckersMP Event Link: https://truckersmp.com/events/84',{member:{roles:[role]}}));
 for(let i=3;i<3+count;i++)messages.push(message(i,'ordinary discussion'));
 let files={},counter=1000;
 const calls=[];
 const fetch=async(url,opt={})=>{
   const u=new URL(url),p=u.pathname,method=opt.method||'GET';calls.push({p,method,q:u.search});
   const j=x=>new Response(JSON.stringify(x));
   if(p.endsWith('/users/@me'))return j({id:'bot',username:'Kings'});
   if(p.endsWith('/channels/'+F))return j({id:F,guild_id:G,type:15,available_tags:tags});
   if(p.endsWith('/threads/active'))return j({threads:[thread]});
   if(p.includes('/threads/archived/public'))return j({threads:[],has_more:false});
   if(p.includes('/guilds/')&&p.includes('/members/'))return j({roles:[]});
   if(p.includes('/events/'))return j({response:{id:returnedId,meetup_at:'2027-01-03T17:00:00Z',start_at:'2027-01-03T18:00:00Z',departure:{city:'Berlin'},arrive:{city:'Prague'},server:'Simulation 1',game:'ETS2'}});
   if(p.endsWith('/channels/'+T)){
     if(method==='PATCH')thread.applied_tags=JSON.parse(opt.body).applied_tags;
     return j(thread);
   }
   if(p.endsWith('/channels/'+T+'/messages')){
     if(method==='POST'){const m=message(counter++,'',{author:{id:'bot',bot:true},...JSON.parse(opt.body)});messages.push(m);return j(m);}
     const before=u.searchParams.get('before');return j(messages.filter(m=>!before||BigInt(m.id)<BigInt(before)).sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:1).slice(0,100));
   }
   const match=p.match(/\/channels\/\d+\/messages\/(\d+)$/);
   if(match){
     const m=messages.find(x=>x.id===match[1]);
     if(method==='PATCH')Object.assign(m,JSON.parse(opt.body));return j(m);
   }
   throw Error('Unexpected mocked route');
 };
 async function stage(script,{write=false}={}){
  const s=sandbox(script,{files,fetch,env:{DISCORD_WRITE_MODE:'false',CONVOY_FINALIZE_WRITE_MODE:String(write)}});
  let error=null;try{await s.run('main()');}catch(e){error=e;}
  files=Object.fromEntries(s.files);
  return {report:JSON.parse(files['output/convoy-check-results.json']),exit:s.process.exitCode,error};
 }
 return {messages,calls,stage};
}
test('real Checker -> TMP -> Finalizer scans all >100 original messages; early starter fields and decision remain available',async()=>{
 const h=fixture({count:105});let r=await h.stage('convoy-checker.js');assert.equal(r.exit,0);assert.equal(r.report.threads[0].centerSource.eventId,'42');
 r=await h.stage('convoy-truckersmp-sync.js');assert.equal(r.exit,0);assert.equal(r.report.centerSynchronization.complete,true);
 r=await h.stage('convoy-finalize.js',{write:true});assert.equal(r.exit,0);assert.equal(r.report.centerFinalization.complete,true);
 const item=r.report.threads[0];assert.equal(item.status,'Scheduled');assert.equal(item.eventId,'42');assert.equal(item.validation.parsed.eventType,'Partner Convoy');
 assert.equal(item.validation.parsed.kingsSlot,'Confirmed Slot #5');assert.equal(item.truckersmp.id,42);
 assert.equal(h.calls.filter(c=>c.q.includes('before=')).length,3);
 assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
 assert.ok(h.calls.some(c=>c.method==='GET'&&/\/messages\/\d+$/.test(c.p)));
});
test('API response for a different Event ID cannot become authoritative or release later writes',async()=>{
 const h=fixture({returnedId:99});await h.stage('convoy-checker.js');
 const r=await h.stage('convoy-truckersmp-sync.js');assert.equal(r.exit,1);assert.equal(r.report.centerSynchronization.complete,false);
 assert.equal(r.report.threads[0].truckersmpSync.reason,'source-identity-unverified');assert.equal(r.report.threads[0].eventId,'42');
 const f=await h.stage('convoy-finalize.js',{write:true});assert.match(String(f.error),/reconciled source generation/);
 assert.ok(h.calls.every(c=>c.method==='GET'));
});
test('changed original after successful TMP sync blocks all final status writes',async()=>{
 const h=fixture();await h.stage('convoy-checker.js');await h.stage('convoy-truckersmp-sync.js');
 h.messages[0].content+='\nMeeting Point: Changed after sync';
 const r=await h.stage('convoy-finalize.js',{write:true});
 assert.equal(r.exit,1);assert.equal(r.report.centerFinalization.complete,false);
 assert.equal(r.report.threads[0].status,'Error');assert.ok(h.calls.every(c=>c.method==='GET'));
});
test('old staff approval does not follow a newly authorized Event ID correction',async()=>{
 const h=fixture({corrected:true,correction:true,returnedId:84});
 let r=await h.stage('convoy-checker.js');assert.equal(r.report.threads[0].eventId,'84');assert.equal(r.report.threads[0].staffStatus,null);
 r=await h.stage('convoy-truckersmp-sync.js');assert.equal(r.exit,0);
 r=await h.stage('convoy-finalize.js');assert.equal(r.report.threads[0].status,'Ready for Approval');
});
test('existing workflow gates Center-dependent writes on successful source synchronization and finalization',()=>{
 const y=fs.readFileSync(path.join(__dirname,'../.github/workflows/convoy-checker.yml'),'utf8');
 for(const stage of [3,4,5,7,9]){
  const block=y.slice(y.indexOf('id: convoy_stage_'+stage),y.indexOf('        env:',y.indexOf('id: convoy_stage_'+stage)));
  assert.match(block,/convoy_stage_0.outcome == 'success'/);
  assert.match(block,/convoy_stage_1.outcome == 'success'/);
  assert.match(block,/convoy_stage_2.outcome == 'success'/);
 }
});
