'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');

test('observed-only map rows survive differing global totals without writing proof or stats',async()=>{
  const s=sandbox('tracker.js');
  s.run(`getOfficialMemberIds=async()=>new Set([1000001,1000002]);
    getServers=async()=>[{name:'Simulation',game:'ETS2',mapId:4,reportedPlayers:3},{name:'US',game:'ATS',mapId:10,reportedPlayers:2}];
    getPlayers=async(server)=>server.mapId===4?[{MpId:1000001,Name:'Driver A',VtcId:64284,X:1,Y:2},{MpId:2000001,Name:'Other',VtcId:0}]:
      [{MpId:1000002,Name:'Driver B',VtcId:64284},{MpId:2000002,Name:'Other B',VtcId:0}];
    getOptionalCities=async()=>[];waitForMapRefresh=async()=>{};`);
  const result=await s.run('getObservedKingsOnline()');
  assert.equal(result.players.length,2);
  assert.equal(result.memberCount,2);
  assert.ok(result.players.every(p=>!('X' in p)&&!('Y' in p)));
  assert.equal(s.files.size,0);
  await assert.rejects(s.run('getKingsOnline(new Set([1000001,1000002]),{observedOnly:true})'),/Only 0\/2/);
  assert.equal(JSON.parse(s.files.get('output/live-map-coverage.json')).reason,'population-mismatch');
  assert.equal(s.files.has('data/live-tracker-snapshot.json'),false);
});
test('positive display rejects ambiguous identities and changed roster, never marks offline',async()=>{
  for(const rows of [
    [{MpId:1000001,Name:'A',VtcId:0}],
    [{MpId:1000001,Name:'A',VtcId:64284},{MpId:1000001,Name:'A',VtcId:64284}],
    [{MpId:0,Name:'A',VtcId:64284}]
  ]){
    const s=sandbox('tracker.js');
    s.run("getOfficialMemberIds=async()=>new Set([1000001]);getServers=async()=>[{name:'S',game:'ETS2',mapId:4,reportedPlayers:3}];getPlayers=async()=>"+JSON.stringify(rows)+";getOptionalCities=async()=>[];");
    await assert.rejects(s.run('getObservedKingsOnline()'));
    assert.equal(s.files.size,0);
  }
  const s=sandbox('tracker.js');
  s.run("var reads=0;getOfficialMemberIds=async()=>new Set([++reads===1?1000001:1000002]);getServers=async()=>[{name:'S',game:'ETS2',mapId:4,reportedPlayers:3}];getPlayers=async()=>[{MpId:1000001,Name:'A',VtcId:64284}];getOptionalCities=async()=>[];");
  await assert.rejects(s.run('getObservedKingsOnline()'),/fresh and consistent/);
});
test('all 109 large driver records have intact map links within existing Discord message limits',()=>{
  const s=sandbox('tracker.js');
  const players=Array.from({length:109},(_,i)=>({tmpId:1000000+i,name:'Long [Driver] name '+i+' x'.repeat(30),city:'A long city name',server:'Simulation '+i%11,game:i%2?'ETS2':'ATS'}));
  const result=s.run('buildDiscordEmbeds('+JSON.stringify(players)+',{includeContent:true})');
  assert.equal(result.displayed,109);
  const links=(result.content+'\n'+result.embeds.map(e=>e.description).join('\n')).match(/https:\/\/map\.truckersmp\.com\/\?follow=\d+\)/g)||[];
  assert.equal(new Set(links).size,109);
  assert.ok(result.content.length<=2000&&result.embeds.length<=10);
  assert.ok(result.embeds.every(e=>e.description.length<=4096));
  assert.ok(result.embeds.reduce((n,e)=>n+e.description.length+e.title.length,0)<=6000);
});
test('normal layout preserves profile and individual map link',()=>{
  const s=sandbox('tracker.js');
  const e=s.run("buildDiscordEmbeds([{tmpId:123,name:'Test Driver',server:'S',game:'ETS2',city:'City'}])");
  assert.match(e[1].description,/\[Profile\]\(https:\/\/truckersmp\.com\/user\/123\)/);
  assert.match(e[1].description,/\[Live Map\]\(https:\/\/map\.truckersmp\.com\/\?follow=123\)/);
});
test('observed fallback display keeps full online count unavailable and does not change other displays',()=>{
  const s=sandbox('live-outage-notice.js',{env:{KINGS_TRACKER_SOURCE_MODE:'auto'}});
  const result=s.run("outageEmbed(SETTINGS[0],null,{observedAt:new Date().toISOString(),vtcMemberCount:109},{observedAt:new Date().toISOString(),players:[]})");
  assert.match(result.title,/Observed Drivers/);
  assert.match(result.description,/complete Kings online count is unavailable/);
  assert.match(result.fields.find(f=>f.name==='Kings Drivers currently online').value,/Unavailable/);
  assert.match(s.run("outageEmbed(SETTINGS[1],null,{observedAt:new Date().toISOString(),vtcMemberCount:109}).title"),/Official Data/);
});

test('fallback stores and reads back whole observed-link display, then clears it when source is unavailable',async()=>{
  let state={content:'',embeds:[]},patches=0,reads=0;
  const s=sandbox('live-outage-notice.js',{
    env:{KINGS_TRACKER_SOURCE_MODE:'auto',DISCORD_WEBHOOK_URL:'https://discord.com/api/webhooks/123456789012345678/test'},
    files:{'data/live-tracker-snapshot.json':JSON.stringify({discordMessageId:'123456789012345679'})},
    fetch:async(url,request)=>{
      if(request.method==='PATCH'){state=JSON.parse(request.body);patches++;}
      if(request.method==='GET')reads++;
      return new Response(JSON.stringify(state),{headers:{'content-type':'application/json'}});
    }
  });
  const result=await s.run("var official={observedAt:new Date().toISOString(),vtcMemberCount:109}; var observed={observedAt:new Date().toISOString(),players:[{tmpId:123,name:'Test Driver',server:'S',game:'ETS2',city:'City'}]};updateExisting(SETTINGS[0],official,observed)");
  assert.equal(result.observedLinks,1);
  assert.equal(reads,2);
  assert.equal(patches,1);
  assert.match(JSON.stringify(state),/map\.truckersmp\.com\/\?follow=123/);
  const cleared=await s.run("updateExisting(SETTINGS[0],official,null)");
  assert.equal(cleared.observedLinks,0);
  assert.equal(patches,2);
  assert.equal(reads,4);
  assert.doesNotMatch(JSON.stringify(state),/follow=123/);
  assert.equal(state.embeds.length,1);
});
test('fallback delivery records aggregate link evidence only, not a complete source',()=>{
  const s=sandbox('live-outage-notice.js');
  const proof=s.run("recordFallbackDelivery({official:{vtcMemberCount:109},displayResults:SETTINGS.map(x=>({label:x.label,ok:true})),observedMapDisplay:{observedAt:new Date().toISOString(),displayedLinks:2,players:[{name:'Private'}]}})");
  assert.equal(proof.livePlayerCountsAvailable,false);
  assert.equal(proof.observedMapDisplay.complete,false);
  assert.equal(proof.observedMapDisplay.displayedLinks,2);
  assert.doesNotMatch(JSON.stringify(proof),/Private|players/);
});

test('a completed map observation with no matches is explicit, never a global zero',()=>{
  const s=sandbox('live-outage-notice.js',{env:{KINGS_TRACKER_SOURCE_MODE:'auto'}});
  const result=s.run("outageEmbed(SETTINGS[0],null,{observedAt:new Date().toISOString(),vtcMemberCount:109},{observedAt:new Date().toISOString(),players:[]})");
  assert.match(result.description,/not a verified zero-online result/);
  const proof=s.run("recordFallbackDelivery({official:{vtcMemberCount:109},displayResults:SETTINGS.map(x=>({label:x.label,ok:true})),observedMapDisplay:{observedAt:new Date().toISOString(),displayedLinks:0}})");
  assert.equal(proof.livePlayerCountsAvailable,false);assert.equal(proof.observedMapDisplay.complete,false);assert.equal(proof.observedMapDisplay.displayedLinks,0);
});
test('one-time public endpoint audit verifies schemas and does not emit IDs or payloads',async()=>{
  const {officialAudit}=require('../scripts/map-provider-diagnostic.js');
  const logs=[],calls=[];
  const results=await officialAudit(async url=>{
    calls.push(url);const p=new URL(url).pathname;
    let data;
    if(p.endsWith('/members'))data={error:false,response:{members:[{user_id:987654321,name:'PRIVATE_TEST_NAME'}]}};
    else if(p.endsWith('/roles'))data={error:false,response:{roles:[]}};
    else if(p.endsWith('/news'))data={error:false,response:{news:[]}};
    else if(p.endsWith('/servers'))data={error:false,response:[{name:'S'}]};
    else if(p.endsWith('/events'))data={error:false,response:{upcoming:[{id:876543210}]}};
    else if(p.endsWith('/events/876543210'))data={error:false,response:{id:876543210}};
    else if(p.endsWith('/player/987654321'))data={error:false,response:{id:987654321}};
    else if(p.startsWith('/locations_'))data=[{type:'city'}];
    else throw Error('Unexpected request');
    return new Response(JSON.stringify(data));
  },line=>logs.push(line));
  assert.equal(calls.length,9);assert.ok(Object.values(results).every(Boolean));
  assert.match(logs.join('\n'),/9\/9 verified/);
  assert.doesNotMatch(logs.join('\n'),/987654321|876543210|PRIVATE_TEST_NAME/);
});

test('actual publisher fallback embeds satisfy the independent content audit with the same source generation',()=>{
  const {verifyOfficialFallback}=require('../discord-publication-content-audit');
  const s=sandbox('live-outage-notice.js',{env:{KINGS_TRACKER_SOURCE_MODE:'auto'}});
  const now=Date.now(),at=new Date(now-30000).toISOString(),observedAt=new Date(now-15000).toISOString();
  const milestoneState=require('../discord-milestone-state').initialize({version:2,memberCountAtLastUpdate:110,reachedMilestones:[]},{at,registerAt:at,community:636,drivers:72,trials:0,bots:18});
  s.files.set('data/milestones.json',JSON.stringify(milestoneState));
  const day=at.slice(0,10),series={version:1,source:'truckersmp-official-v2',days:[{date:day,firstAt:at,lastAt:at,firstCount:110,lastCount:110}]};
  const source={version:1,source:'truckersmp-official-v2',sourceMode:'map-independent',updatedAt:at,vtcMemberCount:110,kingsOnline:null,allTruckersMpPlayers:500,ets2AllPlayers:450,atsAllPlayers:50,activeTruckersMpServers:10,membershipObservations:series};
  s.context.official={observedAt:at,vtcMemberCount:110,totalAllPlayers:500,ets2AllPlayers:450,atsAllPlayers:50,activeServers:10};
  s.context.series=series;
  s.context.observation={observedAt,players:[{tmpId:123,name:'Example',game:'ETS2',server:'Simulation',city:'City'}]};
  const posted=s.run("require('./tracker').appendDriverMapEmbeds([outageEmbed(SETTINGS[0],null,official,observation,series)],observation.players,{observed:true})");
  const proof={checkedAt:new Date(now).toISOString(),observedMapDisplay:{status:'observed-only',complete:false,observedAt,displayedLinks:posted.displayed}};
  assert.equal(verifyOfficialFallback(posted,'Live Tracker',source,proof,now),null);
  const stats=s.run("outageEmbed(SETTINGS[1],null,official,null,series)");
  assert.match(stats.fields.find(f=>f.name==='Next Milestone').value,/636\/700.*72\/100/);
  assert.equal(verifyOfficialFallback({embeds:[stats]},'Advanced Statistics',source,proof,now,milestoneState),null);
});
