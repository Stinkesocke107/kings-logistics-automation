'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sandbox}=require('./sandbox.cjs');

test('second complete scan resamples a transient mismatched server without using either discarded frame',async()=>{
 const s=sandbox('tracker.js');
 s.run(`var reads={1:0,2:0}, waits=0;
 getServers=async()=>[{name:'A',mapId:1,game:'ATS',reportedPlayers:1},{name:'B',mapId:2,game:'ETS2',reportedPlayers:2}];
 getPlayers=async(server)=>{const count=++reads[server.mapId];
   if(server.mapId===1)return [{MpId:count===1?101:102,VtcId:64284,Name:'Synthetic A'}];
   if(count<3)return [{MpId:103,VtcId:64284,Name:'Discarded frame'}];
   return [{MpId:104,VtcId:64284,Name:'Current B'},{MpId:200,VtcId:0,Name:'Other'}];};
 waitForMapRefresh=async()=>{waits++;};getOptionalCities=async()=>[];`);
 const rows=await s.run('getKingsOnline(new Set([101,102,103,104]))');
 assert.deepEqual(Array.from(rows,r=>r.tmpId),[102,104]);
 assert.equal(s.run('waits'),2,'one delay before full retry, one before the bounded server resample');
 assert.equal(s.run('JSON.stringify(reads)'),JSON.stringify({1:2,2:3}));
 const coverage=JSON.parse(s.files.get('output/live-map-coverage.json'));
 assert.equal(coverage.reason,'all-servers-verified');
 assert.equal(coverage.serversChecked,2);
});
test('persistent population mismatch stays unavailable after one bounded server recheck',async()=>{
 const s=sandbox('tracker.js');
 s.run(`var reads=0;getServers=async()=>[{name:'S',mapId:1,game:'ETS2',reportedPlayers:2}];
 getPlayers=async()=>{reads++;return [{MpId:123,VtcId:64284,Name:'Synthetic'}];};
 waitForMapRefresh=async()=>{};getOptionalCities=async()=>[];`);
 await assert.rejects(s.run('getKingsOnline(new Set([123]))'),/Only 0\/1/);
 assert.equal(s.run('reads'),3);
 assert.equal(JSON.parse(s.files.get('output/live-map-coverage.json')).reason,'population-mismatch');
 assert.equal(s.files.has('data/live-tracker-snapshot.json'),false);
});
test('second complete scan spends at most two additional map requests across all servers',async()=>{
 const s=sandbox('tracker.js');
 s.run(`var reads={1:0,2:0,3:0};
 getServers=async()=>[1,2,3].map(mapId=>({name:'S'+mapId,mapId,game:'ETS2',reportedPlayers:2}));
 getPlayers=async(server)=>{const n=++reads[server.mapId],id=server.mapId*100;
 const one=[{MpId:id,VtcId:0,Name:'Other'}];
 return (server.mapId===1?n===3:n===2)?one.concat({MpId:id+1,VtcId:0,Name:'Other B'}):one;};
 waitForMapRefresh=async()=>{};getOptionalCities=async()=>[];`);
 await assert.rejects(s.run('getKingsOnline(new Set([999]))'),/Only 2\/3/);
 assert.equal(s.run('JSON.stringify(reads)'),JSON.stringify({1:3,2:2,3:1}));
 assert.equal(JSON.parse(s.files.get('output/live-map-coverage.json')).reason,'population-mismatch');
});
test('recovered frame with duplicate identities still fails closed',async()=>{
 const s=sandbox('tracker.js');
 s.run(`var reads=0;getServers=async()=>[{name:'S',mapId:1,game:'ETS2',reportedPlayers:2}];
 getPlayers=async()=>{reads++;const row={MpId:123,VtcId:64284,Name:'Synthetic'};return reads<3?[row]:[row,row];};
 waitForMapRefresh=async()=>{};getOptionalCities=async()=>[];`);
 await assert.rejects(s.run('getKingsOnline(new Set([123]))'),/Only 0\/1/);
 assert.equal(JSON.parse(s.files.get('output/live-map-coverage.json')).reason,'identity-unverified');
});
test('transport failure is not retried as a population mismatch',async()=>{
 const s=sandbox('tracker.js');
 s.run(`var reads=0;getServers=async()=>[{name:'S',mapId:1,game:'ETS2',reportedPlayers:2}];
 getPlayers=async()=>{reads++;throw Error('Provider failed');};waitForMapRefresh=async()=>{};`);
 await assert.rejects(s.run('getKingsOnline(new Set([123]))'),/Only 0\/1/);
 assert.equal(s.run('reads'),1);
});
