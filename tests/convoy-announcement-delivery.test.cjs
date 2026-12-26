'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');
const G='1114967437788577792',S='1506133821693755502',P='1351613882791366838',I='1550997669596631200',
 B='987654321098765432',T='987654321098765433',R='1476774746480709675';
const now=Date.now(),meeting=new Date(now+30*60000).toISOString(),departure=new Date(now+60*60000).toISOString();
const response=x=>new Response(JSON.stringify(x));
function harness({wrongReadback=false,cancelled=false,wrongId=false,dry=false,slot='Slot 5',pastDeparture=false,duplicate=false,invalidTime=false}={}){
 const channels={[P]:[],[I]:[]};let next=999999999999999999n,posts=0;
 const event={id:wrongId?43:42,name:'Official event',banner:'https://static.truckersmp.com/banner.png',meetup_at:invalidTime?'2027-02-31T12:00:00Z':pastDeparture?new Date(now-60*60000).toISOString():meeting,
  start_at:pastDeparture?new Date(now-30*60000).toISOString():departure,server:'Simulation 1',departure:{city:'Berlin'},arrive:{city:'Prague'},cancelled};
 const source={id:T,channel_id:T,author:{id:'987654321098765439',bot:false},content:'Event ID: 42\nKings Slot: '+slot};
 const transport=(url,options={})=>{
  const u=new URL(url),p=u.pathname.replace('/api/v10',''),method=options.method||'GET';
  if(p==='/users/@me')return response({id:B,bot:true});
  if([S,P,I].some(c=>p==='/channels/'+c)){const id=p.split('/').pop();return response({id,guild_id:G,type:id===S?15:0});}
  if(p==='/guilds/'+G+'/threads/active')return response({threads:[{id:T,parent_id:S,name:'Kings convoy',thread_metadata:{archived:false,locked:false}}]});
  if(p==='/channels/'+T+'/messages')return response([source]);
  if(p.endsWith('/events/42'))return response({response:event});
  const m=/^\/channels\/(\d+)\/messages(?:\/(\d+))?$/.exec(p);
  if(m&&channels[m[1]]){
    const c=m[1],list=channels[c];
    if(method==='POST'){
      posts++;const body=JSON.parse(options.body),msg={id:String(next++),channel_id:c,author:{id:B,bot:true},timestamp:new Date().toISOString(),...body};
      list.unshift(msg);return response(msg);
    }
    if(method==='PATCH'){const msg=list.find(x=>x.id===m[2]);Object.assign(msg,JSON.parse(options.body));return response(msg);}
    if(m[2]){
      const msg=list.find(x=>x.id===m[2]);return response(wrongReadback?{...msg,content:'changed'}:msg);
    }
    return response(list);
  }
  throw Error('Unexpected request');
 };
 const newRun=()=>sandbox('kings-convoy-announcements.js',{fetch:transport,env:{CONVOY_DRY_RUN:String(dry)}});
 if(duplicate)channels[P].push(...[2,1].map(i=>({id:String(999999999999999000n+BigInt(i)),channel_id:P,author:{id:B,bot:true},content:'Kings Convoy Announcement\n🔗 **Event ID:** `42`'})));
 return {newRun,channels,get posts(){return posts;}};
}
test('real-shaped two-hour send requires exact direct GET, stable distinct nonces, and no duplicate on rerun',async()=>{
 const h=harness(),s=h.newRun();await s.run('main()');assert.equal(s.process.exitCode,0);
 assert.equal(h.posts,2);assert.equal(h.channels[P][0].enforce_nonce,true);assert.notEqual(h.channels[P][0].nonce,h.channels[I][0].nonce);
 assert.equal(h.channels[P][0].nonce.length,24);
 assert.ok(s.calls.some(c=>c.options.method==='GET'&&c.url.endsWith('/messages/'+h.channels[P][0].id)));
 const repeat=h.newRun();await repeat.run('main()');assert.equal(repeat.process.exitCode,0);assert.equal(h.posts,2);
});
test('failed direct readback never counts a successful delivery and does not send the internal announcement',async()=>{
 const h=harness({wrongReadback:true}),s=h.newRun();await s.run('main()');
 assert.equal(s.process.exitCode,1);assert.equal(h.posts,1);assert.equal(h.channels[I].length,0);
});
for(const [mode,opts,expected] of [
 ['cancelled',{cancelled:true},0],['past departure',{pastDeparture:true},0],['wrong Event ID',{wrongId:true},1],
 ['invalid UTC',{invalidTime:true},1],['duplicate history',{duplicate:true},1],['dry run',{dry:true},0]
])test('no mutation: '+mode,async()=>{const h=harness(opts),s=h.newRun();await s.run('main()');
 assert.equal(h.posts,0);assert.equal(s.process.exitCode,expected);});
test('pending slot does not ping internal Drivers',async()=>{
 const h=harness({slot:'Pending'}),s=h.newRun();await s.run('main()');assert.equal(h.posts,1);assert.equal(h.channels[I].length,0);
});
test('bounded history refuses overlap and duplicate identities on later pages',async()=>{
 const {scanHistory,uniqueMatches}=require('../convoy-announcement-delivery');
 const first=Array.from({length:100},(_,i)=>({id:String(999999999999999999n-BigInt(i)),channel_id:P,author:{id:B,bot:true},content:i===0?'same':'other'}));
 const second=[{...first[0],id:'999999999999999899'}];
 const rows=await scanHistory(async path=>path.includes('before=')?second:first,P);
 assert.equal(uniqueMatches(rows,P,B,m=>m.content==='same').length,2);
 await assert.rejects(scanHistory(async path=>path.includes('before=')?[first.at(-1)]:first,P));
});
test('independent verifier does not certify a historical or forged message as current delivery',async()=>{
 const h=harness(),send=h.newRun();await send.run('main()');assert.equal(send.process.exitCode,0);
 const runVerifier=async bad=>{
  const msg=h.channels[P][0];
  const s=sandbox('kings-convoy-announcement-verifier.js',{fetch:(url,opts)=>{
   const p=new URL(url).pathname.replace('/api/v10','');
   if(p==='/users/@me')return response({id:B,bot:true});
   if(p==='/channels/'+S||p==='/channels/'+P){const id=p.split('/').pop();return response({id,guild_id:G,type:id===S?15:0});}
   if(p==='/guilds/'+G+'/threads/active')return response({threads:[{id:T,parent_id:S,name:'Kings convoy',thread_metadata:{archived:false,locked:false}}]});
   if(p==='/channels/'+T+'/messages')return response([{id:T,channel_id:T,author:{id:'987654321098765439'},content:'Event ID: 42'}]);
   if(p.endsWith('/events/42'))return response({response:{id:42,name:'Official event',banner:'https://static.truckersmp.com/banner.png',meetup_at:meeting,start_at:departure,server:'Simulation 1',departure:{city:'Berlin'},arrive:{city:'Prague'}}});
   if(p==='/channels/'+P+'/messages')return response([msg]);
   if(p==='/channels/'+P+'/messages/'+msg.id)return response(bad==='layout'?{...msg,embeds:[...msg.embeds].reverse()}:bad?{...msg,timestamp:new Date(now-48*3600000).toISOString()}:msg);
   throw Error('Unexpected request');
  }});await s.run('main()');
  return JSON.parse(s.files.get('output/kings-convoy-announcement-verification.json'));
 };
 const ok=await runVerifier(false);assert.equal(ok.summary.verifiedInWindow,1);
 const bad=await runVerifier(true);assert.equal(bad.summary.verifiedInWindow,0);assert.equal(bad.summary.errors,1);
 const layout=await runVerifier('layout');assert.equal(layout.summary.verifiedInWindow,0);assert.equal(layout.summary.errors,1);
});
test('Driver reminder rejects wrong original attachment, multiple previous messages and unreadable readback',async()=>{
 const channel='500',thread='123456789012345678',messageId='123456789012345679',attachmentId='123456789012345680';
 const item={threadId:thread,eventId:'42',centerSource:{identityStatus:'verified'},truckersmpSync:{ok:true,authoritative:true},truckersmp:{id:42,bannerUrl:'https://static.truckersmp.com/banner.png'},eventUnix:Math.floor(Date.parse(meeting)/1000),validation:{parsed:{kingsSlot:'Slot 5'}},kingsSlotImage:{messageId,attachmentId}};
 for(const mode of ['correct','wrongAttachment','wrongPath','duplicate','wrongReadback','wrongOrder']){
  const rows=[];let posts=0;
  const marker='🚨 **Kings Driver Convoy Reminder — 1 Hour**',url='https://cdn.discordapp.com/attachments/'+thread+'/'+attachmentId+'/slot.png';
  if(mode==='duplicate')for(let i=2;i>=1;i--)rows.push({id:String(900000000000000000n+BigInt(i)),channel_id:channel,author:{id:B,bot:true},content:marker+'\n🔒 **Source Thread:** `'+thread+'`'});
  const s=sandbox('convoy-driver-reminders.js',{files:{'output/convoy-check-results.json':'{}'},fetch:(route,opts)=>{
   const p=new URL(route).pathname.replace('/api/v10',''),method=opts.method||'GET';
   if(p==='/channels/'+thread+'/messages/'+messageId)return response({id:messageId,channel_id:thread,attachments:[{id:mode==='wrongAttachment'?'123456789012345681':attachmentId,url:mode==='wrongPath'?url.replace(thread,'999999999999999999'):url,filename:'slot.png',content_type:'image/png'}]});
   if(p==='/channels/'+channel+'/messages'&&method==='GET')return response(rows);
   if(p==='/channels/'+channel+'/messages'&&method==='POST'){
    posts++;const m={id:'999999999999999999',channel_id:channel,author:{id:B,bot:true},...JSON.parse(opts.body)};rows.unshift(m);return response(m);
   }
   if(p==='/channels/'+channel+'/messages/'+rows[0]?.id)return response(mode==='wrongReadback'?{...rows[0],embeds:[]}:mode==='wrongOrder'?{...rows[0],embeds:[...rows[0].embeds].reverse()}:rows[0]);
   throw Error('Unexpected');
  }});s.context.i=item;s.context.m=marker;
  const send=()=>s.run('sendReminder("500",i,m,"One hour","Prepare","'+B+'","'+R+'")');
  if(mode==='correct'){assert.equal((await send()).action,'sent');assert.equal((await send()).action,'already-current');assert.equal(posts,1);assert.equal(rows[0].embeds[0].image.url,'https://static.truckersmp.com/banner.png');assert.equal(rows[0].embeds.at(-1).image.url,url);}
  else{await assert.rejects(send());assert.equal(posts,['wrongReadback','wrongOrder'].includes(mode)?1:0);}
 }
});

test('Driver role lookup uses the configured guild role, never a channel ID or arbitrary fuzzy match',async()=>{
 const resolve=async(roles,env={})=>{
  const s=sandbox('convoy-driver-reminders.js',{env,files:{'output/convoy-check-results.json':'{}'},fetch:(route)=>{
   assert.ok(new URL(route).pathname.endsWith('/guilds/'+G+'/roles'));
   return response(roles);
  }});
  return s.run('resolveDriverRole()');
 };
 assert.equal((await resolve([{id:'400',name:'Convoy Driver'},{id:'401',name:'Convoy Driver'}],{DISCORD_DRIVER_ROLE_ID:'401'})).id,'401');
 assert.equal((await resolve([{id:'400',name:'Kings Driver'}])).id,'400');
 await assert.rejects(resolve([{id:'400',name:'Convoy Driver'},{id:'401',name:'Convoy Driver'}]),/DRIVER_ROLE_UNVERIFIED/);
 await assert.rejects(resolve([{id:'400',name:'Kings Driver'},{id:'401',name:'Driver'}]),/DRIVER_ROLE_UNVERIFIED/);
 await assert.rejects(resolve([{id:'401',name:'Retired Driver'}]),/DRIVER_ROLE_UNVERIFIED/);
 await assert.rejects(resolve([{id:G,name:'Convoy Driver'}]),/DRIVER_ROLE_UNVERIFIED/);
});
test('independent announcement verifier fails for a bot post before the two-hour window',async()=>{
 const upcoming=new Date(now+5*3600000).toISOString();
 const meetUnix=Math.floor(Date.parse(upcoming)/1000);
 const msg={id:'999999999999999999',channel_id:P,author:{id:B,bot:true},timestamp:new Date(now).toISOString(),
 content:'Kings Convoy Announcement\n🔗 **Event ID:** `42`\n<t:'+meetUnix+':t> https://truckersmp.com/events/42'};
 const s=sandbox('kings-convoy-announcement-verifier.js',{fetch:(url,opts)=>{
  assert.equal(opts.method||'GET','GET');
  const p=new URL(url).pathname.replace('/api/v10','');
  if(p==='/users/@me')return response({id:B,bot:true});
  if(p==='/channels/'+S||p==='/channels/'+P){const id=p.split('/').pop();return response({id,guild_id:G,type:id===S?15:0});}
  if(p==='/guilds/'+G+'/threads/active')return response({threads:[{id:T,parent_id:S,name:'Kings convoy',thread_metadata:{archived:false,locked:false}}]});
  if(p==='/channels/'+T+'/messages')return response([{id:T,channel_id:T,author:{id:'987654321098765439'},content:'Event ID: 42'}]);
  if(p.endsWith('/events/42'))return response({response:{id:42,meetup_at:upcoming,start_at:new Date(now+6*3600000).toISOString()}});
  if(p==='/channels/'+P+'/messages')return response([msg]);
  if(p==='/channels/'+P+'/messages/'+msg.id)return response(msg);
  throw Error('Unexpected request');
 }});
 await s.run('main()');
 const report=JSON.parse(s.files.get('output/kings-convoy-announcement-verification.json'));
 assert.equal(report.summary.premature,1);assert.equal(s.process.exitCode,1);
});
