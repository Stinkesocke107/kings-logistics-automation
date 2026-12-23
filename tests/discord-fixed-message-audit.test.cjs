'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {driverEmbeddedDataMatches:matches}=require('../discord-fixed-message-audit');
const now=Date.parse('2026-12-23T12:05:00Z');
const summary={version:4,source:'discord-kings-driver-role',loaRetired:true,updatedAt:'2026-12-23T12:04:30Z',currentDrivers:71,trialOnly:1,registeredKingsDates:71,unregisteredDrivers:0};
const labels={driver:'🔵 Current Drivers',hr:'🔵 Discord Driver & HR Overview',management:'🚛 Discord Drivers — Live'};
const make=(key,at=now-60000)=>({embeds:[{fields:[{name:labels[key],value:'Discord Kings Drivers **71** • Trials **1** • Original records **71/71**\nSource <t:'+Math.floor(at/1000)+':R>.'}]}]});
test('all three existing dashboards match a fresh and exact Discord-only aggregate',()=>{
 for(const key of Object.keys(labels))assert.equal(matches({key},make(key),summary,now),true);
});
test('stale or future observations, wrong counts, old content and inconsistent summary fail closed',()=>{
 const key='driver';
 assert.equal(matches({key},make(key,now-4*3600000),summary,now),false);
 assert.equal(matches({key},make(key,now),summary,now),false);
 const old=make(key);old.embeds[0].fields.push({name:'Active LOA',value:'**0**'});
 assert.equal(matches({key},old,summary,now),false);
 const wrong=make(key);wrong.embeds[0].fields[0].value=wrong.embeds[0].fields[0].value.replace('71/71','70/71');
 assert.equal(matches({key},wrong,summary,now),false);
 const duplicates=make(key);duplicates.embeds[0].fields.push(duplicates.embeds[0].fields[0]);
 assert.equal(matches({key},duplicates,summary,now),false);
 for(const invalid of [{...summary,loaRetired:false},{...summary,unregisteredDrivers:1},{...summary,updatedAt:'2026-12-22T12:00:00Z'},{...summary,source:'truckersmp'}])
  assert.equal(matches({key},make(key),invalid,now),false);
});
