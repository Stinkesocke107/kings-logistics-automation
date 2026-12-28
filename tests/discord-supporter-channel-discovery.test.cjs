'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DEFAULT_GUILD}=require('../kings-discord-channel-source');
const {discoverSupporterChannels}=require('../discord-channel-inventory-audit');
const ch=(n,name,type=0,extra={})=>({id:String(100000000000000000n+BigInt(n)),name,type,...extra});
const audit=cs=>Object.fromEntries(discoverSupporterChannels(cs,DEFAULT_GUILD).map(x=>[x.key,x.status]));
test('existing supporter wall, benefits and boost notification hints are only candidates',()=>{
 const channels=[ch(1,'💙︱supporter-wall'),ch(2,'supporter-benefits'),ch(3,'server-boosts',5)];
 assert.deepEqual(audit(channels),{'supporter-wall':'CANDIDATE_ONLY','supporter-benefits':'CANDIDATE_ONLY','boost-thanks':'CANDIDATE_ONLY','supporter-lounge':'NOT_FOUND_BY_NAME','supporter-suggestions':'NOT_FOUND_BY_NAME'});
 const output=JSON.stringify(discoverSupporterChannels(channels,DEFAULT_GUILD));
 assert.ok(channels.every(c=>!output.includes(c.id)));
});
test('duplicate, missing or different type supporter hints cannot establish a destination',()=>{
 assert.deepEqual(audit([ch(1,'supporter-wall'),ch(2,'supporters'),ch(3,'supporter-benefits',4),ch(4,'old-server-boosts')]),
  {'supporter-wall':'AMBIGUOUS','supporter-benefits':'NOT_FOUND_BY_NAME','boost-thanks':'NOT_FOUND_BY_NAME','supporter-lounge':'NOT_FOUND_BY_NAME','supporter-suggestions':'NOT_FOUND_BY_NAME'});
 assert.ok(discoverSupporterChannels([ch(1,'supporters'),ch(1,'supporter-benefits')],DEFAULT_GUILD)
  .every(x=>x.status==='INVENTORY_UNVERIFIED'));
});

test('current supporter-thanks, lounge and suggestions naming is recognized without assigning destinations',()=>{
 const channels=[ch(1,'💙︱supporter-thanks',5),ch(2,'supporter-lounge'),ch(3,'supporter-suggestions',15)];
 const results=audit(channels);
 for(const k of ['boost-thanks','supporter-lounge','supporter-suggestions'])assert.equal(results[k],'CANDIDATE_ONLY');
 assert.equal(results['supporter-wall'],'NOT_FOUND_BY_NAME');
 assert.equal(audit([...channels,ch(4,'boost-thanks')])['boost-thanks'],'AMBIGUOUS');
 assert.equal(audit([ch(5,'supporter-lounge',4)])['supporter-lounge'],'NOT_FOUND_BY_NAME');
 assert.ok(channels.every(c=>!JSON.stringify(results).includes(c.id)));
});
