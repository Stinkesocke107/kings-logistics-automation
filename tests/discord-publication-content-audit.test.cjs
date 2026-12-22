'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const a=require('../discord-publication-content-audit');
const now=Date.parse('2026-11-21T21:00:00Z');
const mk=(t,minutes=10)=>new Date(t-minutes*60000).toISOString();
test('outage embeds must state online unavailability not zero',()=>{
 const cfg=a.OUTAGE[0];
 const valid={embeds:[{title:cfg.title,description:'Status temporarily unavailable; drivers not being marked online or offline',fields:[{name:'Current online count',value:'**Unavailable — not zero**'}]}]};
 assert.equal(a.verifyOutage(valid,cfg.title),null);
 assert.equal(a.verifyOutage({embeds:[{...valid.embeds[0],fields:[{name:'Current online count',value:'**0 online**'}]}]},cfg.title),'outage-online-unavailable-field-missing');
 assert.equal(a.verifyNormal(valid,cfg.title),'outage-still-shown-after-fresh-snapshot');
 const actualWording={embeds:[{...valid.embeds[0],description:'Current TruckersMP player status is temporarily unavailable. No one is being marked online or offline from missing information.'}]};
 assert.equal(a.verifyOutage(actualWording,cfg.title),null);
});
test('Staff role dashboard checks explicit distinction from HR appointments and source counts',()=>{
 const st={channelId:'1551675877178474526',messageId:'1559808918761373737',updatedAt:mk(now),totalStaff:11};
 const m={id:st.messageId,channel_id:st.channelId,author:{id:'111111111111111111'},embeds:[{title:'👔 Kings Staff Leadership — Live Role Overview',description:'Current Discord Staff hierarchy roles only. A role does NOT prove an HR-approved Staff appointment',fields:[{name:'Total unique Staff members',value:'**11**'},{name:'Staff appointment / HR authorization',value:'**Not verified**'}]}]};
 assert.equal(a.verifyStaff(m,st,{currentStaff:11,updatedAt:mk(now)},m.author.id,now),null);
 assert.equal(a.verifyStaff(m,st,{currentStaff:14,updatedAt:mk(now)},m.author.id,now),'staff-aggregate-source-disagrees');
 m.embeds[0].fields[1].value='**Approved**';
 assert.equal(a.verifyStaff(m,st,null,m.author.id,now),'staff-unverified-appointments-not-marked');
});
test('latest News message matches stored article, target channel and webhook publisher',()=>{
 const s={discordMessageId:'1570643828749242409',discordChannelId:'1479853315264217202',url:'https://truckersmp.com/vtc/64284/news/72143',title:'Kings Logistics News'};
 const m={id:s.discordMessageId,channel_id:s.discordChannelId,webhook_id:'123456789123456789',embeds:[{url:s.url,title:s.title}]};
 assert.equal(a.verifyNews(m,s,m.webhook_id),null);
 assert.equal(a.verifyNews({...m,webhook_id:'111111111111111111'},s,m.webhook_id),'news-message-or-publisher-mismatch');
});
test('monitor/convoy audits reject stale or duplicate bot messages while omitting all bodies from output',()=>{
 const bot='123456789123456789';
 const monitor={author:{id:bot},content:'👑 **Kings Systems — Live Monitor**\n**Overall Status:** `UNHEALTHY`\n**Production Readiness:** `UNHEALTHY`\n**Automation Coverage:** 31/32\n🕒 **Last Check:** <t:'+Math.floor((now-600000)/1000)+':F>'};
 assert.equal(a.verifyMonitor([monitor],bot,now),null);
 assert.equal(a.verifyMonitor([{...monitor,content:monitor.content.replace('👑','<:Kings_Logistics_Logo:1545254529648431124>')}],bot,now),null);
 assert.equal(a.verifyMonitor([monitor,monitor],bot,now),'monitor-duplicate-visible');
 const pinned={...monitor,id:a.MONITOR_FIXED_MESSAGE_ID};
 assert.equal(a.verifyMonitor([pinned],bot,now,a.MONITOR_FIXED_MESSAGE_ID),null);
 assert.equal(a.verifyMonitor([{...pinned,id:'123456789123456789'}],bot,now,a.MONITOR_FIXED_MESSAGE_ID),'monitor-fixed-message-identity-mismatch');
 assert.equal(a.verifyMonitor([{...pinned,content:'Unrelated message\n'+monitor.content}],bot,now,a.MONITOR_FIXED_MESSAGE_ID),'monitor-message-missing');
 assert.equal(a.verifyMonitor([{...pinned,content:monitor.content.replace(/<t:\d+:F>/,'<t:99999999999999999999999999:F>')}],bot,now,a.MONITOR_FIXED_MESSAGE_ID),'monitor-check-timestamp-stale');
 const convoy={author:{id:bot},content:'👑 **Kings Logistics | Convoy Overview**\nLatest Kings Convoy Center snapshot <t:'+Math.floor((now-600000)/1000)+':R>\nConvoy Planning\nSystem Overview'};
 assert.equal(a.verifyConvoyOverview([convoy],bot,now),null);
 assert.equal(a.verifyConvoyOverview([{...convoy,content:convoy.content.replace('👑','<:Kings_Logistics_Logo:1545254529648431124>')}],bot,now),null);
 assert.equal(a.verifyConvoyOverview([convoy,convoy],bot,now),'convoy-overview-duplicate-visible');
});
test('publisher-observed IDs allow direct lookup for updated messages older than latest 100',()=>{
 assert.equal(a.MONITOR_FIXED_MESSAGE_ID,'1576078548131913839');
 assert.equal(a.configuredMonitorMessageId({}),'1576078548131913839');
 assert.equal(a.configuredMonitorMessageId({SYSTEM_MONITOR_MESSAGE_ID:'123456789123456789'}),'123456789123456789');
 assert.equal(a.CONVOY_FIXED_MESSAGE_ID,'1550990101838954508');
 const code=fs.readFileSync(path.join(__dirname,'../discord-publication-content-audit.js'),'utf8');
 assert.match(code,/ownedFixedAndRecent\(monitorId,target,readOnly\)/);
 assert.match(code,/ownedFixedAndRecent\(CONVOY_CHANNEL,CONVOY_FIXED_MESSAGE_ID/);
 assert.match(code,/recent\.filter\(m=>String\(m\?\.id\|\|''\)!==String\(fixed\.id\)\)/);
});
test('webhook URLs are validated and never logged; audit uses GET only',()=>{
 assert.equal(a.webhookIdentity('https://discord.com/api/webhooks/123456789123456789/secrettoken'),'123456789123456789');
 assert.equal(a.webhookUrl('https://discord.com/api/webhooks/123456789123456789/secrettoken','123456789123456788'),'https://discord.com/api/webhooks/123456789123456789/secrettoken/messages/123456789123456788');
 assert.equal(a.webhookUrl('https://malicious.example/api/webhooks/123456789123456789/secrettoken','123456789123456788'),null);
 const code=fs.readFileSync(path.join(__dirname,'../discord-publication-content-audit.js'),'utf8');
 assert.doesNotMatch(code,/method:\s*['"](?:POST|PATCH|PUT|DELETE)['"]/);
 assert.doesNotMatch(code,/console\.log\([^\n]*message\.content/);
 assert.match(code,/if\(verified!==total\)throw/);
});

test('monitor audit and writer share the same configured fixed-message target',()=>{
 const writer=fs.readFileSync(path.join(__dirname,'../.github/workflows/system-monitoring.yml'),'utf8');
 const audit=fs.readFileSync(path.join(__dirname,'../.github/workflows/leadership-dashboard-verification.yml'),'utf8');
 const expected="SYSTEM_MONITOR_MESSAGE_ID: ${{ secrets.SYSTEM_MONITOR_MESSAGE_ID || '1576078548131913839' }}";
 assert.ok(writer.includes(expected));
 assert.ok(audit.includes(expected));
 assert.match(audit,/id: verify_scripts/);
 assert.match(audit,/name: Audit protected Kings Driver register[^\n]*\n\s+if:.*steps\.verify_scripts\.outcome == 'success'/);
});

test('explicit hierarchy count label works only with the same qualified source, single field and exact count',()=>{
 const st={channelId:'1551675877178474526',messageId:'123456789012345678',totalStaff:12,updatedAt:mk(now)};
 const owner='111111111111111111';
 const embed={title:'👔 Kings Staff Leadership — Live Role Overview',description:'Current Discord Staff hierarchy roles only. A role does NOT prove an HR-approved Staff appointment.',fields:[{name:'Total unique Staff hierarchy members',value:'**12**'},{name:'Staff appointment / HR authorization',value:'**Not verified**'}]};
 const msg={id:st.messageId,channel_id:st.channelId,author:{id:owner},embeds:[embed]};
 assert.equal(a.verifyStaff(msg,st,null,owner,now),null);
 assert.equal(a.verifyStaff({...msg,embeds:[{...embed,fields:[...embed.fields,{name:'Total unique Staff members',value:'**12**'}]}]},st,null,owner,now),'staff-role-count-mismatch');
 assert.equal(a.verifyStaff({...msg,embeds:[{...embed,fields:[{name:'Total unique Staff hierarchy members',value:'**11**'},embed.fields[1]]}]},st,null,owner,now),'staff-role-count-mismatch');
});

test('current Convoy Overview heading and qualified planning claims retain the fresh-source and ownership checks',()=>{
 const bot='123456789012345678',stamp=Math.floor((now-600000)/1000);
 const msg={author:{id:bot},content:'👑 **Kings Logistics | Convoy Overview**\nKings Convoy Center snapshot <t:'+stamp+':R>\n## Planning — UTC claims only\nRemaining headroom UNVERIFIED; review required.\n## System Overview'};
 assert.equal(a.verifyConvoyOverview([msg],bot,now),null);
 assert.equal(a.verifyConvoyOverview([{...msg,content:msg.content.replace('Remaining headroom UNVERIFIED; review required.','All slots available.')}],bot,now),'convoy-overview-contract-missing');
 assert.equal(a.verifyConvoyOverview([{...msg,content:msg.content.replace(String(stamp),String(stamp-181*60))}],bot,now),'convoy-overview-source-stale');
 assert.equal(a.verifyConvoyOverview([{...msg,author:{id:'999999999999999999'}}],bot,now),'convoy-overview-missing');
});
