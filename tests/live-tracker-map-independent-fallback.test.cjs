'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {sandbox}=require('./sandbox.cjs');

const root=path.resolve(__dirname,'..');
const workflow=fs.readFileSync(path.join(root,'.github/workflows/live-tracker.yml'),'utf8');
const id='123456789012345678';
const webhook='https://discord.com/api/webhooks/'+id+'/safe-test-token';
const snapshot={
  version:2,updatedAt:'2026-11-18T16:00:21.037Z',
  members:110,discordMessageId:id,online:1,ets2Online:1,atsOnline:0,
  activeServers:[{game:'ETS2',name:'Simulation 1',online:1,isEvent:false}]
};

function step(name){
  const start=workflow.indexOf('      - name: '+name+'\n');
  assert.ok(start>=0,'Missing workflow step: '+name);
  const next=workflow.indexOf('\n      - name: ',start+8);
  return workflow.slice(start,next<0?undefined:next);
}
function notice({stored=snapshot,fetch:transport,enabled=false}={}){
  return sandbox('live-outage-notice.js',{
    files:{
      'data/live-tracker-snapshot.json':JSON.stringify(stored),
      'data/statistics.json':JSON.stringify({messageId:id,sourceSnapshotAt:stored.updatedAt}),
      'data/central-overview.json':JSON.stringify({messageId:id})
    },
    env:{
      DISCORD_WEBHOOK_URL:webhook,
      STATS_DISCORD_WEBHOOK_URL:webhook.replace('safe-test-token','statistics-token'),
      CENTRAL_OVERVIEW_WEBHOOK_URL:webhook.replace('safe-test-token','overview-token'),
      TRUCKERSMP_OFFICIAL_FEED_ENABLED:enabled?'true':'false'
    },
    fetch:transport
  });
}
const json=value=>new Response(JSON.stringify(value),{
  status:200,headers:{'content-type':'application/json'}
});

test('one failed map scan keeps the fallback running but skips every map-dependent publisher',()=>{
  const tracker=step('Update Kings Live Tracker');
  assert.match(tracker,/id: live_tracker/);
  assert.match(tracker,/continue-on-error: true/);
  const fallback=step('Continue Kings Live Systems without the live map');
  assert.match(fallback,/steps\.live_tracker\.outcome == 'failure'/);
  assert.doesNotMatch(fallback,/continue-on-error: true/);
  assert.match(fallback,/node live-outage-notice\.js/);
  assert.match(fallback,/TRUCKERSMP_OFFICIAL_FEED_ENABLED: 'true'/);
  for(const name of [
    'Update Kings Advanced Statistics',
    'Verify Tracker and Statistics use the same source generation',
    'Update Kings Central Overview'
  ]){
    assert.match(step(name),/steps\.live_tracker\.outcome == 'success'/,name);
  }
  const persistence=step('Save Kings Live System Data and API Health Together');
  assert.match(persistence,/if: always\(\)/);
  assert.match(persistence,/data\/api-health/);
  assert.match(persistence,/data\/live-tracker-snapshot\.json/);
  assert.match(persistence,/data\/live-systems-delivery\.json/);
  const full=step('Record full Live Systems delivery evidence');
  assert.match(full,/steps\.live_tracker\.outcome == 'success'/);
  assert.match(full,/recordVerifiedLive/);
});

test('missing stored tracker message is an honest degraded-mode failure, not a green run',async()=>{
  const s=notice({stored:{...snapshot,discordMessageId:null}});
  await s.run('main()');
  assert.equal(s.process.exitCode,1);
  assert.ok(s.calls.every(call=>call.options.method!=='POST'),'No POST, no guessed replacement');
  assert.equal(JSON.parse(s.files.get('data/live-tracker-snapshot.json')).online,1);
});

test('deleted tracker message fails fallback closed without creating a duplicate',async()=>{
  const s=notice({fetch:async(url,options)=>{
    assert.ok(url.endsWith('/messages/'+id));
    assert.equal(options.method,'GET');
    return new Response('not found',{status:404});
  }});
  await s.run('main()');
  assert.equal(s.process.exitCode,1);
  assert.ok(s.calls.length>=1 && s.calls.every(x=>x.options.method==='GET'),'No duplicate created');
  assert.equal(JSON.parse(s.files.get('data/live-tracker-snapshot.json')).updatedAt,snapshot.updatedAt);
});

test('fallback without any map or official API still displays unavailable (never fake zero)',async()=>{
  const sent=[],stored=new Map();
  const s=notice({fetch:async(url,options)=>{
    if(options.method==='GET')return json(stored.get(url)||{embeds:[{title:'Previous verified live data'}]});
    assert.equal(options.method,'PATCH');
    const payload=JSON.parse(options.body);sent.push(payload);stored.set(url,payload);
    return new Response(null,{status:204});
  }});
  await s.run('main()');
  assert.equal(s.process.exitCode,0);
  const proof=JSON.parse(s.files.get('data/live-systems-delivery.json'));
  assert.equal(proof.mode,'fallback-delivered');
  assert.equal(proof.source,'status-only');
  assert.equal(proof.allDisplaysVerified,true);
  assert.equal(proof.displaysVerified.length,3);
  assert.equal(proof.sourceSnapshotAt,snapshot.updatedAt);
  assert.equal(sent.length,3);
  assert.deepEqual(sent[0].allowed_mentions,{parse:[]});
  assert.match(sent[0].embeds[0].description,/temporarily unavailable/);
  assert.match(sent[0].embeds[0].fields[1].value,/Unavailable — not zero/);
  assert.doesNotMatch(JSON.stringify(sent),/Currently Online|Kings Drivers Online: 0/);
  assert.equal(s.files.get('data/live-tracker-snapshot.json'),JSON.stringify(snapshot));
});

test('missing Statistics target is not silently treated as a working live fallback',async()=>{
  const patches=[],stored=new Map();
  const s=notice({fetch:async(url,options)=>{
    if(options.method==='GET'){
      if(url.includes('statistics-token'))return new Response('missing',{status:404});
      return json(stored.get(url)||{embeds:[{title:'Old live data'}]});
    }
    assert.equal(options.method,'PATCH');
    patches.push(url);stored.set(url,JSON.parse(options.body));
    return new Response(null,{status:204});
  }});
  await s.run('main()');
  assert.equal(s.process.exitCode,1);
  assert.equal(patches.length,2,'Other available displays are still made safe');
  const proof=JSON.parse(s.files.get('data/live-systems-delivery.json'));
  assert.equal(proof.mode,'fallback-incomplete');
  assert.equal(proof.allDisplaysVerified,false);
  assert.equal(proof.displaysVerified.length,2);
  assert.ok(!patches.some(url=>url.includes('statistics-token')));
  assert.ok(s.calls.every(call=>['GET','PATCH'].includes(call.options.method)));
  assert.equal(JSON.parse(s.files.get('data/live-tracker-snapshot.json')).updatedAt,snapshot.updatedAt);
});

test('missing Central Overview target is a real fallback failure and never creates messages',async()=>{
  const s=notice({fetch:async(url,options)=>{
    if(options.method==='GET'){
      if(url.includes('overview-token'))return new Response('missing',{status:404});
      return json({embeds:[{title:'Old live data'}]});
    }
    assert.equal(options.method,'PATCH');
    return new Response(null,{status:204});
  }});
  await s.run('main()');
  assert.equal(s.process.exitCode,1);
  assert.ok(s.calls.every(call=>call.options.method!=='POST'&&call.options.method!=='DELETE'));
  assert.equal(JSON.parse(s.files.get('data/live-tracker-snapshot.json')).online,snapshot.online);
});

test('Statistics and Central Overview keep verified historical peaks without inventing current online players',()=>{
  const snapshotAt='2026-11-18T16:00:21.037Z';
  const s=sandbox('live-outage-notice.js',{files:{
    'data/live-tracker-snapshot.json':JSON.stringify({updatedAt:snapshotAt}),
    'data/statistics.json':JSON.stringify({
      sourceSnapshotAt:snapshotAt,
      allTime:{peakOnline:8,peakETS2:8,peakATS:1},
      history:[{date:'2026-11-18',peakOnline:8}]
    }),
    'data/changelog-history.json':JSON.stringify({changelogs:[
      {id:'S01-KL08',publishedAt:'2026-11-19T12:00:00Z'},
      {id:'S01-KL09',publishedAt:'2026-11-21T12:00:00Z'}
    ]})
  }});
  const stats=s.run("outageEmbed(SETTINGS[1],readSafeState('statistics.json'))");
  const central=s.run("outageEmbed(SETTINGS[2],{})");
  const tracker=s.run("outageEmbed(SETTINGS[0],{})");
  for(const value of [stats,central]){
    const field=value.fields.find(x=>x.name.includes('Historical tracked online peak'));
    assert.ok(field,'Previously verified historical peak must remain visible');
    assert.match(field.value,/8 Kings Members/);
    assert.match(field.value,/ETS2 peak: \*\*8\*\*/);
    assert.match(field.value,/ATS peak: \*\*1\*\*/);
    assert.match(field.value,/Last confirmed player-data sample/);
    assert.match(value.fields.find(x=>x.name==='Current online count').value,/Unavailable — not zero/);
    assert.doesNotMatch(value.description,/8 Kings Members Online/);
  }
  assert.equal(tracker.fields.some(x=>x.name.includes('Historical tracked online peak')),false);
  const last=central.fields.find(x=>x.name.includes('Latest archived Kings Changelog'));
  assert.ok(last,'The archived Changelog is independent of the failed map provider');
  assert.match(last.value,/S01-KL09/);
  assert.equal(stats.fields.some(x=>x.name.includes('Latest archived Kings Changelog')),false);
});

test('invalid history, unconfirmed samples and future changelogs are never displayed as verified',()=>{
  const s=sandbox('live-outage-notice.js',{files:{
    'data/statistics.json':JSON.stringify({
      sourceSnapshotAt:'2030-01-01T00:00:00Z',
      allTime:{peakOnline:999,peakETS2:999,peakATS:999},
      history:[{date:'2026-11-18',peakOnline:999}]
    }),
    'data/changelog-history.json':JSON.stringify({changelogs:[
      {id:'S01-KL99',publishedAt:'2030-01-01T00:00:00Z'},
      {id:'BAD-INJECTED-<@everyone>',publishedAt:'2026-11-22T12:00:00Z'}
    ]})
  }});
  const central=s.run("outageEmbed(SETTINGS[2],{})");
  assert.equal(central.fields.some(x=>x.name.includes('Historical tracked online peak')),false);
  assert.equal(central.fields.some(x=>x.name.includes('Latest archived Kings Changelog')),false);
  assert.match(central.fields[1].value,/Unavailable — not zero/);
  assert.doesNotMatch(JSON.stringify(central),/BAD-INJECTED|999 Kings Members/);
});

test('PATCH acknowledgement cannot establish all-displays fallback proof when actual readback is stale',async()=>{
 const stored=new Map();
 const s=notice({fetch:async(url,options)=>{
   if(options.method==='GET')return json(url.includes('overview-token')?{embeds:[{title:'Old live data'}]}:stored.get(url)||{embeds:[{title:'Old live data'}]});
   assert.equal(options.method,'PATCH');stored.set(url,JSON.parse(options.body));return new Response(null,{status:204});
 }});
 await s.run('main()');
 const proof=JSON.parse(s.files.get('data/live-systems-delivery.json'));
 assert.equal(s.process.exitCode,1);assert.equal(proof.mode,'fallback-incomplete');
 assert.equal(proof.allDisplaysVerified,false);assert.equal(proof.displaysVerified.includes('Central Overview'),false);
});
