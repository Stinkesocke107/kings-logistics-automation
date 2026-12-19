'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { sandbox } = require('./sandbox.cjs');

test('Live Tracker skips only officially confirmed zero-player servers and scans occupied servers', async () => {
  const s=sandbox('tracker.js');
  s.run([
    "getCities=async()=>[{name:'City',x:0,y:0}];",
    "getServers=async()=>[",
    "{name:'Empty',game:'ATS',mapId:1,reportedPlayers:0,isEvent:false},",
    "{name:'Other',game:'ETS2',mapId:2,reportedPlayers:1,isEvent:false},",
    "{name:'Busy',game:'ETS2',mapId:3,reportedPlayers:1,isEvent:false}",
    "];",
    "var lookedUp=[];",
    "getPlayers=async(server)=>{lookedUp.push(server.name);return server.name==='Busy'?",
    "[{VtcId:64284,MpId:1234567,Name:'Kings',X:0,Y:0}]:[{VtcId:0,MpId:1234568,Name:'Other'}];};"
  ].join('\n'));
  const players=await s.run('getKingsOnline()');
  assert.equal(players.length,1);
  assert.equal(players[0].tmpId,1234567);
  assert.equal(s.run('JSON.stringify(lookedUp)'),JSON.stringify(['Other','Busy']));
});

test('Live Tracker accepts all-zero official servers as verified empty observation', async () => {
  const s=sandbox('tracker.js');
  s.run([
    "getCities=async()=>[];",
    "getServers=async()=>[",
    "{name:'Empty ATS',game:'ATS',mapId:1,reportedPlayers:0},",
    "{name:'Empty ETS2',game:'ETS2',mapId:2,reportedPlayers:0}",
    "];",
    "var queried=false;",
    "getPlayers=async()=>{queried=true;throw Error('Empty server must not be queried.');};"
  ].join('\n'));
  assert.equal((await s.run('getKingsOnline()')).length,0);
  assert.equal(s.run('queried'),false);
});

test('Live Tracker still fails closed if occupied or unknown server request fails', async () => {
  const s=sandbox('tracker.js');
  s.run([
    "getCities=async()=>[];",
    "getServers=async()=>[",
    "{name:'Empty',game:'ATS',mapId:1,reportedPlayers:0},",
    "{name:'Unknown',game:'ETS2',mapId:2,reportedPlayers:null}",
    "];",
    "getPlayers=async()=>{throw Error('Map provider unavailable.');};"
  ].join('\n'));
  await assert.rejects(s.run('getKingsOnline()'),/Only 1\/2/);
});

test('Official server list preserves missing counts as unknown, zero as zero', async () => {
  const serverList=[
    {name:'Empty',online:true,mapid:1,game:'ETS2',players:0},
    {name:'Missing',online:true,mapid:2,game:'ETS2'},
    {name:'Malformed',online:true,mapid:3,game:'ATS',players:'0'},
    {name:'Busy',online:true,mapid:4,game:'ETS2',players:4}
  ];
  const payload=(x)=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}});
  const s=sandbox('tracker.js',{fetch:async(url)=>{
    if(url==='https://api.truckersmp.com/v2/servers')return payload({error:false,response:serverList});
    throw Error('Unexpected network URL: '+url);
  }});
  const servers=await s.run('getServers()');
  const byName=new Map(servers.map(z=>[z.name,z.reportedPlayers]));
  assert.equal(byName.get('Empty'),0);
  assert.equal(byName.get('Missing'),null);
  assert.equal(byName.get('Malformed'),null);
  assert.equal(byName.get('Busy'),4);
});

test('Map failure retains aggregate snapshot; unknown maps never count as zero',()=>{
  const src=fs.readFileSync(require('node:path').join(__dirname,'../tracker.js'),'utf8');
  assert.match(src,/throw new Error\(\s*'Only ' \+ successfulServerChecks/);
  assert.match(src,/if\(before===0\)/);
  assert.match(src,/const before=knownPopulation\(observation\(server\)\?\.reportedPlayers\)/);
  assert.match(src,/Number\.isSafeInteger\(server\.players\)/);
  assert.match(src,/Only after the Discord update succeeds do we save/);
});

test('occupied, unknown or duplicate map populations cannot produce false complete statistics',async()=>{
  for(const [server,players] of [
    [{reportedPlayers:5},[]],
    [{reportedPlayers:2},[{MpId:1,VtcId:64284,Name:'Kings'}]],
    [{reportedPlayers:null},[]],
    [{reportedPlayers:1},[{MpId:1,Name:'Unknown'}]],
    [{reportedPlayers:2},[{MpId:1,VtcId:0,Name:'A'},{MpId:1,VtcId:0,Name:'A'}]]
  ]){
    const s=sandbox('tracker.js');
    s.run('getServers=async()=>'+JSON.stringify([{name:'Busy',mapId:1,game:'ETS2',...server}])+';getPlayers=async()=>'+JSON.stringify(players));
    await assert.rejects(s.run('getKingsOnline()'),/Only 0\/1/);
  }
});
test('invalid active server metadata cannot be silently removed from global coverage',async()=>{
  for(const bad of [{online:true,name:'Unknown',mapid:0,game:'ATS'},{online:true,name:'Unknown',mapid:1,game:'Unknown'},{online:'true',name:'Unknown',mapid:1,game:'ETS2'}]){
    const s=sandbox('tracker.js',{fetch:async()=>new Response(JSON.stringify({error:false,response:[bad]}))});
    await assert.rejects(s.run('getServers()'));
  }
});
test('live workflow preserves an active pass and refuses to conceal safe-push failure',()=>{
  const yaml=fs.readFileSync(require('node:path').join(__dirname,'../.github/workflows/live-tracker.yml'),'utf8');
  assert.match(yaml,/cancel-in-progress: false/);
  assert.match(yaml,/ref: main/);
  assert.doesNotMatch(yaml,/git reset --hard origin\/main/);
  assert.match(yaml,/bash scripts\/git-safe-push.sh main/);
});


test('Map identity diagnostics distinguish invalid fields without exposing player data',async()=>{
  for(const [players,expected] of [
    [[{MpId:0,VtcId:0,Name:'PRIVATE_TEST_NAME'}],'invalid-player-id'],
    [[{MpId:123,VtcId:null,Name:'PRIVATE_TEST_NAME'}],'invalid-vtc-id'],
    [[{MpId:123,VtcId:0,Name:' '}],'invalid-player-name'],
    [[{MpId:123,VtcId:0,Name:'PRIVATE_TEST_NAME'},{MpId:123,VtcId:0,Name:'PRIVATE_TEST_NAME'}],'duplicate-player-id']
  ]){
    const s=sandbox('tracker.js');
    const errors=[];
    s.context.console.error=(...args)=>errors.push(args.join(' '));
    s.run('getServers=async()=>'+JSON.stringify([{name:'Busy',mapId:1,game:'ETS2',reportedPlayers:players.length}])+';getPlayers=async()=>'+JSON.stringify(players));
    await assert.rejects(s.run('getKingsOnline()'),/Only 0\/1/);
    assert.ok(errors.includes('Map identity validation failed: '+expected));
    assert.ok(errors.every(line=>!line.includes('PRIVATE_TEST_NAME')));
  }
});


test('Official roster resolves missing map VTC fields without dropping Kings members',async()=>{
  const s=sandbox('tracker.js');
  s.run("getServers=async()=>[{name:'Busy',mapId:1,game:'ATS',reportedPlayers:2}];getCities=async()=>[];getPlayers=async()=>[{MpId:123,Name:'Kings',VtcId:null},{MpId:456,Name:'Other'}];");
  const players=await s.run('getKingsOnline(new Set([123]))');
  assert.equal(players.length,1);
  assert.equal(players[0].tmpId,123);
});
test('Explicit map membership conflicts still fail closed',async()=>{
  for(const player of [{MpId:123,Name:'Kings',VtcId:0},{MpId:456,Name:'Other',VtcId:64284}]){
    const s=sandbox('tracker.js');
    s.run("getServers=async()=>[{name:'Busy',mapId:1,game:'ATS',reportedPlayers:1}];getPlayers=async()=>"+JSON.stringify([player]));
    await assert.rejects(s.run('getKingsOnline(new Set([123]))'),/Only 0\/1/);
  }
});


test('Population mismatch waits once before a fresh complete scan',async()=>{
  const s=sandbox('tracker.js');
  s.run("var waits=0, reads=0; waitForMapRefresh=async()=>{waits++;};getCities=async()=>[];getServers=async()=>[{name:'Busy',mapId:1,game:'ATS',reportedPlayers:2}];getPlayers=async()=>{reads++;return reads===1?[{MpId:123,Name:'Kings',VtcId:64284}]:[{MpId:123,Name:'Kings',VtcId:64284},{MpId:456,Name:'Other',VtcId:0}];};");
  const players=await s.run('getKingsOnline(new Set([123]))');
  assert.equal(players.length,1);
  assert.equal(s.run('waits'),1);
  assert.equal(s.run('reads'),2);
});
