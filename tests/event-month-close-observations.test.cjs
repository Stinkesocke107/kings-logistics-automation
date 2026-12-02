'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {nextMonthClosures,nextInvitationMonths,validateMonthlyState}=require('../event-month-close-observations');
const {encryptEventState,decryptEventState}=require('../event-leadership-state');
const base={version:1,lastSnapshot:null,changeLog:[],publishedDailyKeys:[],publishedWeeklyKeys:[],publishedMonthlyKeys:[],weeklyReports:[],monthlyReports:[]};
function ledger(at,rows=[]){return {version:1,observedAt:at,completeHistory:false,attendanceVerified:false,deletionAuthorized:false,rows};}
function row(at){return {source:'convoy-center',legacy:false,threadId:'1550619824005062698',eventId:'1234',platformId:'truckersmp',name:'private',eventDate:'2026-11-30',departureAtUtc:'2026-11-30T20:00:00.000Z',eventType:'Partner Convoy',status:'Completed',confirmedKingsSlot:true,route:null,server:null,game:null,lastSeenAt:at};}
test('UTC month close stores source claims and revisions, never backfills absent months',()=>{
  const a='2026-12-01T00:00:00.000Z',b='2026-12-02T00:00:00.000Z';
  let rows=nextMonthClosures(undefined,ledger(a));
  assert.equal(rows[0].key,'2026-11');
  assert.equal(rows[0].claims.historyComplete,false);
  assert.deepEqual(nextMonthClosures(rows,ledger(b)),rows);
  rows=nextMonthClosures(rows,ledger(b,[row(b)]));
  assert.equal(rows[0].claims.participated,1);
  assert.equal(rows[0].revision,2);
  assert.equal(rows.length,1);
  assert.throws(()=>nextMonthClosures(rows,ledger(a)),/invalid/);
  assert.throws(()=>validateMonthlyState({eventMonthClosures:[{...rows[0],claims:{...rows[0].claims,historyComplete:true}}]}),/invalid/);
  const state={...base,eventMonthClosures:rows};
  assert.deepEqual(decryptEventState(encryptEventState(state,'x'.repeat(32)),'x'.repeat(32)),state);
});
test('invitation history retains independently validated last observations by month',()=>{
  const {summarizeTracker,GUILD,FORUM}=require('../event-invitation-tracker-source');
  function obs(at){return summarizeTracker({forum:{id:FORUM,guild_id:GUILD,type:15,available_tags:[]},threads:[],messagesByThread:new Map(),nowMs:Date.parse(at)});}
  const nov=obs('2026-11-30T23:59:00Z'),dec=obs('2026-12-01T00:00:00Z');
  const a=nextInvitationMonths(undefined,nov);
  const b=nextInvitationMonths(a,dec);
  assert.deepEqual(b.map(x=>x.key),['2026-11','2026-12']);
  assert.deepEqual(nextInvitationMonths(b,dec),b);
  assert.throws(()=>nextInvitationMonths(b,nov),/invalid/);
  assert.throws(()=>validateMonthlyState({invitationMonthObservations:[{key:'2026-10',observation:nov}]}),/invalid/);
  const state={...base,invitationMonthObservations:b};
  assert.deepEqual(decryptEventState(encryptEventState(state,'x'.repeat(32)),'x'.repeat(32)),state);
});
