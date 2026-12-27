'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {resolveIdentity,assertSameSource,assertTruckersMpIdentity}=require('../convoy-center-source');
const {sandbox}=require('./sandbox.cjs');
const fs=require('node:fs'),path=require('node:path');
const G='1114967437788577792',F='1550619824005062697',T='1550619824005062101',role='1114967608920395866';
const id=n=>String(BigInt(T)+BigInt(n));
const message=(n,content,options={})=>({id:id(n),author:{id:'human'},content,timestamp:new Date(Date.now()+n).toISOString(),...options});
const starter=()=>message(0,'TruckersMP Event: https://truckersmp.com/events/42\nEvent Type: Partner Convoy\nResponsible Staff: <@123456789012345678>\nKings Slot: Confirmed Slot #5\nMeeting Point: Berlin',{attachments:[{id:'51',filename:'slot.png',content_type:'image/png',url:'https://cdn.discordapp.com/attachments/'+T+'/51/slot.png'}]});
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
 const reissued={...a,attachments:[{...a.attachments[0],url:'https://cdn.discordapp.com/attachments/'+T+'/51/slot.png?new-signature'}]};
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
 let event={id:returnedId,name:'Public Convoy',vtc:{name:'Public Host'},meetup_at:'2027-01-03T17:00:00Z',start_at:'2027-01-03T18:00:00Z',departure:{city:'Berlin'},arrive:{city:'Prague'},server:'Simulation 1',game:'ETS2'};
 const calls=[];
 const fetch=async(url,opt={})=>{
   const u=new URL(url),p=u.pathname,method=opt.method||'GET';calls.push({p,method,q:u.search});
   const j=x=>new Response(JSON.stringify(x));
   if(p.endsWith('/users/@me'))return j({id:'bot',username:'Kings'});
   if(p.endsWith('/channels/'+F))return j({id:F,guild_id:G,type:15,available_tags:tags});
   if(p.endsWith('/threads/active'))return j({threads:[thread]});
   if(p.includes('/threads/archived/public'))return j({threads:[],has_more:false});
   if(p.includes('/guilds/')&&p.includes('/members/'))return j({roles:[]});
   if(p.includes('/events/'))return j({response:event});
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
  return {report:JSON.parse(files['output/convoy-check-results.json']),overview:files['output/convoy-overview.json']?JSON.parse(files['output/convoy-overview.json']):null,exit:s.process.exitCode,error};
 }
 return {messages,calls,stage,thread,getEvent:()=>event,setEvent:v=>event=v};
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

test('blank fields never consume the next labelled line or restore an older cleared value',async()=>{
 const {readLabeledField}=require('../convoy-center-source');
 assert.deepEqual(readLabeledField('Kings Slot:\nEvent Type: Partner Convoy',['Kings Slot']),{value:null,rawValue:''});
 assert.equal(readLabeledField('> **Kings Slot:** Confirmed Slot #9',['Kings Slot']).value,'Confirmed Slot #9');
 const h=fixture();h.messages.push(message(3,'Responsible Staff: unknown'));
 await h.stage('convoy-checker.js');await h.stage('convoy-truckersmp-sync.js');
 const r=await h.stage('convoy-finalize.js');
 assert.equal(r.report.threads[0].validation.parsed.responsibleStaff,null);
 assert.equal(r.report.threads[0].status,'Needs Information');
});
test('all thirteen field observations are reflected in the existing Overview report; changed API fields update subsequent runs only once',async()=>{
 const h=fixture();
 async function cycle(){
   await h.stage('convoy-checker.js');await h.stage('convoy-truckersmp-sync.js');
   const f=await h.stage('convoy-finalize.js',{write:true});assert.equal(f.exit,0);assert.ifError(f.error);
   const v=await h.stage('convoy-overview.js');assert.equal(v.exit,0);assert.ifError(v.error);
   const item=f.report.threads[0],entry=v.overview.registeredConvoys[0];
   assert.equal(Object.keys(item.fieldReview.fields).length,13);
   assert.deepEqual(entry.fieldReview,item.fieldReview);
   assert.deepEqual(v.overview.fieldReviewSummary,f.report.fieldReviewSummary);
   assert.equal(f.report.fieldReviewSummary.reviewed,1);
   return {item,entry};
 }
 let r=await cycle();
 for(const key of Object.keys(r.item.fieldReview.fields))assert.equal(r.item.fieldReview.fields[key],'observed',key);
 assert.equal(r.entry.publicEventName,'Public Convoy');assert.equal(r.entry.organizer,'Public Host');
 const writes=h.calls.filter(c=>c.method==='POST'||c.method==='PATCH').length;
 await cycle();
 assert.equal(h.calls.filter(c=>c.method==='POST'||c.method==='PATCH').length,writes,'unchanged source must not publish again');
 h.setEvent({...h.getEvent(),name:'Changed Public Convoy',vtc:{name:'Changed Host'},server:'Simulation 2',start_at:'2027-01-03T19:00:00Z'});
 r=await cycle();
 assert.equal(r.entry.publicEventName,'Changed Public Convoy');assert.equal(r.entry.organizer,'Changed Host');assert.equal(r.entry.server,'Simulation 2');
 assert.equal(r.entry.departureAtUtc,'2027-01-03T19:00:00.000Z');
 assert.equal(h.calls.filter(c=>c.method==='POST'||c.method==='PATCH').length,writes+1,'only existing status message changes');
 const posted=h.messages.find(m=>m.author.bot===true);assert.match(JSON.stringify(posted.embeds),/Changed Host/);assert.match(JSON.stringify(posted.embeds),/Simulation 2/);
});
test('missing public name organizer server and invalid departure are flagged without inventing fields or an approval',async()=>{
 const h=fixture();
 h.setEvent({...h.getEvent(),name:null,vtc:null,server:null,start_at:'2027-02-31T12:00:00Z'});
 await h.stage('convoy-checker.js');await h.stage('convoy-truckersmp-sync.js');
 const r=await h.stage('convoy-finalize.js'),v=r.report.threads[0].fieldReview.fields;
 for(const k of ['eventName','organizer','departureTime','server'])assert.equal(v[k],'missing');
 assert.equal(r.report.threads[0].departureAtUtc,null);
 assert.equal(r.report.threads[0].fieldReview.advisoryOnly,true);
});
test('new pending slot correction does not silently re-certify an older uploaded image',async()=>{
 const h=fixture();h.messages.push(message(3,'Kings Slot: pending'));
 await h.stage('convoy-checker.js');await h.stage('convoy-truckersmp-sync.js');
 let r=await h.stage('convoy-finalize.js');
 assert.equal(r.report.threads[0].slotEvidenceConflict,true);
 assert.equal(r.report.threads[0].validation.checks.kingsSlotConfirmed,false);
 assert.equal(r.report.threads[0].fieldReview.fields.kingsSlot,'review');
 assert.equal(r.report.threads[0].status,'Needs Information');
 assert.equal(r.report.threads[0].validation.parsed.kingsSlotImages.length,1,'original evidence retained');
 h.messages.push(message(4,'New slot image',{attachments:[{id:'52',filename:'new-slot.png',content_type:'image/png'}]}));
 await h.stage('convoy-checker.js');await h.stage('convoy-truckersmp-sync.js');
 r=await h.stage('convoy-finalize.js');
 assert.equal(r.report.threads[0].slotEvidenceConflict,false);
 assert.equal(r.report.threads[0].validation.checks.kingsSlotConfirmed,true);
});
test('changed original thread title or forum tags midway through sync blocks stale status writes',async()=>{
 for(const change of [h=>h.thread.name='New title',h=>h.thread.applied_tags=['999']]){
  const h=fixture();await h.stage('convoy-checker.js');await h.stage('convoy-truckersmp-sync.js');
  change(h);
  const r=await h.stage('convoy-finalize.js',{write:true});
  assert.equal(r.exit,1);assert.equal(r.report.centerFinalization.complete,false);
  assert.ok(h.calls.every(c=>c.method==='GET'));
 }
});
test('no field review certification for skipped or erroneous source rows; no identifiers or actual values in aggregate',()=>{
 const {summarizeConvoyFields,inspectConvoyFields}=require('../convoy-center-source');
 const x={name:'private-name',eventId:'1234',centerSource:{identityStatus:'verified'},status:'Scheduled',validation:{parsed:{}}};
 x.fieldReview=inspectConvoyFields(x);
 const a=summarizeConvoyFields([x,{threadId:'private-id',archived:true},{testThread:true},{error:'private-error'}]);
 assert.equal(a.reviewed,1);assert.equal(a.notReviewed,2);
 assert.equal(a.fields.eventName.unavailable,1);
 assert.doesNotMatch(JSON.stringify(a),/private-name|private-id|1234|private-error/);
});

test('existing quote-formatted and multiline category fields remain compatible without guessing a category',async()=>{
 const {readLabeledField,normalizeEventType}=require('../convoy-center-source');
 for(const text of ['> **Event Type:** Partner Convoy','> **Event Type:**\n> **Partner Convoy**','Event Type-Partner Convoy','**Convoy Type:** partner convoy']){
   assert.equal(normalizeEventType(readLabeledField(text,['Event Type','Convoy Type']).value),'Partner Convoy',text);
 }
 assert.equal(readLabeledField('Event Type:\nMeeting Time: 18:00 UTC',['Event Type']).value,null);
 for(const line of ['> **Event Type:** Partner Convoy','> **Event Type:**\n> **Partner Convoy**']){
   const h=fixture();h.messages[0].content=h.messages[0].content.replace('Event Type: Partner Convoy',line);
   await h.stage('convoy-checker.js');await h.stage('convoy-truckersmp-sync.js');
   const r=await h.stage('convoy-finalize.js');
   assert.equal(r.report.threads[0].validation.parsed.eventType,'Partner Convoy');
   assert.equal(r.report.threads[0].fieldReview.fields.category,'observed');
   assert.equal(r.report.fieldReviewSummary.categoryCompatibility.previousCategoriesLost,0);
 }
});

test('real Checker -> TMP -> Finalizer creates one Kings-styled card with website banner first and same-thread slot last, and updates in place',async()=>{
 const h=fixture();
 const banner='https://static.truckersmp.com/images/events/original-banner.png';
 h.setEvent({...h.getEvent(),banner,dlcs:{12:'Going East!'}});
 async function cycle(){
   await h.stage('convoy-checker.js');await h.stage('convoy-truckersmp-sync.js');
   const r=await h.stage('convoy-finalize.js',{write:true});assert.equal(r.exit,0);assert.ifError(r.error);
   return h.messages.find(m=>m.author.bot===true);
 }
 const first=await cycle(),firstId=first.id;
 assert.equal(first.embeds.length,3);
 assert.equal(first.embeds[0].image.url,banner);
 assert.equal(first.embeds[1].title,'Public Convoy');
 assert.equal(first.embeds[1].url,'https://truckersmp.com/events/42');
 assert.equal(first.embeds[1].color,0x182DFF);
 assert.match(first.embeds[1].fields[1].value,/Going East!/);
 assert.match(first.embeds[1].fields[0].value,/Meetup:.*<t:/);
 assert.equal(first.embeds[2].image.url,'https://cdn.discordapp.com/attachments/'+T+'/51/slot.png');
 assert.deepEqual(first.allowed_mentions,{parse:[]});
 const writes=()=>h.calls.filter(c=>['POST','PATCH'].includes(c.method)&&c.p.includes('/messages')).length;
 const count=writes();
 h.messages[0].attachments[0].url+='?renewed-signature';
 assert.equal((await cycle()).id,firstId);assert.equal(writes(),count);
 const next='https://static.truckersmp.com/images/events/new-banner.png';
 h.setEvent({...h.getEvent(),banner:next});
 const changed=await cycle();assert.equal(changed.id,firstId);assert.equal(changed.embeds[0].image.url,next);assert.equal(writes(),count+1);
 h.setEvent({...h.getEvent(),banner:null});
 const missing=await cycle();assert.equal(missing.id,firstId);assert.equal(missing.embeds.length,2);
 assert.match(missing.embeds[0].fields[3].value,/Event banner.*Not available/);
 assert.equal(missing.embeds[1].title,'Kings Slot');
 assert.equal(writes(),count+2);
 assert.equal(h.messages.filter(m=>m.author.bot).length,1);
});

test('optional absent forum tags and explicit empty tags represent the same new untagged thread',async()=>{
 for(const omitFromList of [false,true]){
  const h=fixture();
  if(omitFromList)delete h.thread.applied_tags;
  let r=await h.stage('convoy-checker.js');
  assert.equal(r.exit,0); assert.deepEqual(r.report.threads[0].appliedTagIds,[]);
  r=await h.stage('convoy-truckersmp-sync.js');assert.equal(r.exit,0);
  if(omitFromList)h.thread.applied_tags=[];else delete h.thread.applied_tags;
  r=await h.stage('convoy-finalize.js',{write:true});assert.ifError(r.error);
  assert.equal(r.exit,0);assert.equal(r.report.centerFinalization.complete,true);
  assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
 }
});
test('absent tags cannot silently erase known tags; malformed tag arrays remain unsafe',async()=>{
 for(const [initial,changed] of [[['999'],undefined],[[],null],[[],['999','999']],[[],['999']]]){
  const h=fixture();h.thread.applied_tags=initial;
  await h.stage('convoy-checker.js');await h.stage('convoy-truckersmp-sync.js');
  if(changed===undefined)delete h.thread.applied_tags;else h.thread.applied_tags=changed;
  const r=await h.stage('convoy-finalize.js',{write:true});
  assert.equal(r.exit,1);assert.equal(r.report.centerFinalization.complete,false);
  assert.ok(h.calls.every(c=>c.method==='GET'));
 }
});
