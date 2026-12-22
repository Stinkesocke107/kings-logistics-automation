const assert = require('node:assert/strict');
const { test } = require('node:test');
const { sandbox } = require('./sandbox.cjs');

const isoDaysAgo = (days) => new Date(Date.now() - days * 86400000).toISOString();

test('Driver Management applies Grace, Active, Info, Attention and HR Review thresholds correctly', () => {
  const s = sandbox('driver-management.js');

  const grace = s.run(`evaluateActivity({
    current:true,
    firstObservedAt:'${isoDaysAgo(5)}',
    joinDate:'${isoDaysAgo(5)}',
    lastOnlineSeenAt:null
  })`);
  assert.equal(grace.level, 'Grace');

  const active = s.run(`evaluateActivity({
    current:true,
    firstObservedAt:'${isoDaysAgo(40)}',
    joinDate:'${isoDaysAgo(40)}',
    lastOnlineSeenAt:'${isoDaysAgo(6)}'
  })`);
  assert.equal(active.level, 'Active');
  assert.equal(active.inactiveDays, 6);

  const info = s.run(`evaluateActivity({
    current:true,
    firstObservedAt:'${isoDaysAgo(40)}',
    joinDate:'${isoDaysAgo(40)}',
    lastOnlineSeenAt:'${isoDaysAgo(7)}'
  })`);
  assert.equal(info.level, 'Info');

  const attention = s.run(`evaluateActivity({
    current:true,
    firstObservedAt:'${isoDaysAgo(40)}',
    joinDate:'${isoDaysAgo(40)}',
    lastOnlineSeenAt:'${isoDaysAgo(14)}'
  })`);
  assert.equal(attention.level, 'Attention');

  const hr = s.run(`evaluateActivity({
    current:true,
    firstObservedAt:'${isoDaysAgo(60)}',
    joinDate:'${isoDaysAgo(60)}',
    lastOnlineSeenAt:'${isoDaysAgo(30)}'
  })`);
  assert.equal(hr.level, 'HR Review');

  const left = s.run(`evaluateActivity({current:false,lastOnlineSeenAt:'${isoDaysAgo(1)}'})`);
  assert.equal(left.level, 'Left');
});

test('Driver Management keeps fresh roster while map outage leaves online unknown and activity unchanged', async () => {
  const {sandbox}=require('./sandbox.cjs');
  const s=sandbox('driver-management.js',{
    fetch:async url=>{
      if(url.includes('/v2/servers'))return new Response('unavailable',{status:403});
      throw Error('Unexpected external request '+url);
    }
  });
  const result=await s.run('getOnlineObservation(new Set([14351]))');
  assert.equal(result.available,false);
  assert.equal(result.onlineMap,null);
  const old=isoDaysAgo(90);
  const previous={
    version:3, initializedAt:old, updatedAt:old,
    drivers:[{tmpId:17,username:'Driver',joinDate:old,firstObservedAt:old,
      lastOnlineSeenAt:isoDaysAgo(20),current:true,activityLevel:'Info',
      activityLevelSince:old,inactiveDays:20}]
  };
  const current=[{tmpId:17,username:'Driver',joinDate:old,vtcMemberId:3}];
  const state=s.run('updateState('+JSON.stringify(previous)+','+JSON.stringify(current)+',new Map())');
  assert.equal(state.drivers.length,1);
  assert.equal(state.drivers[0].activityLevel,'Info','Never invent new inactivity escalation during map outage');
  const summary=s.run('buildSummary('+JSON.stringify(state)+',new Map(),false)');
  assert.equal(summary.currentDrivers,1);
  assert.equal(summary.onlineNow,null,'Unavailable online counts must not be displayed as zero');
  assert.equal(summary.onlineObservationStatus,'unavailable');
  const message=s.run('buildLeadershipMessage('+JSON.stringify(state)+','+JSON.stringify(summary)+',[])');
  assert.match(message,/Online now:\*\* Unavailable \(map service\)/);
});

test('Driver Management reports zero Kings online when a complete population contains no Kings member', async () => {
  const {sandbox}=require('./sandbox.cjs');
  const s=sandbox('driver-management.js',{
    fetch:async url=>{
      if(url.includes('/v2/servers'))return new Response(JSON.stringify({error:false,response:[{
        name:'Simulation 1',online:true,mapid:1,game:'ETS2',players:1
      }]}),{status:200});
      if(url.includes('tracker.ets2map.com'))return new Response(JSON.stringify({Success:true,Data:[{VtcId:0,MpId:9000,Name:'Nonmember'}]}),{status:200});
      throw Error('Unexpected external request '+url);
    }
  });
  const result=await s.run('getOnlineObservation(new Set([14351]))');
  assert.equal(result.available,true);
  assert.equal(result.onlineMap.size,0);
  const state={drivers:[{tmpId:10,current:true,username:'A',joinDate:isoDaysAgo(5)}],updatedAt:new Date().toISOString()};
  const summary=s.run('buildSummary('+JSON.stringify(state)+',new Map(),true)');
  assert.equal(summary.onlineNow,0);
  assert.equal(summary.onlineObservationStatus,'verified-live');
});

test('Leadership views never present missing map observations as zero or duplicate Loyalty tenure', () => {
  const {sandbox}=require('./sandbox.cjs');
  const now=new Date().toISOString();
  const mState={updatedAt:now,drivers:[{
    tmpId:1,username:'Driver',current:true,activityLevel:'Active',
    firstObservedAt:now,joinDate:now
  }]};
  const summary={currentDrivers:1,onlineNow:null,onlineObservationStatus:'unavailable',
    activity:{active:1,grace:0,approvedLeave:0,info7Days:0,attention14Days:0,hrReview30Days:0},
    tenure:{under1Month:1,newestDrivers:[],longestServing:[]}};
  const loa=sandbox('driver-loa.js');
  const text=loa.run('buildLeadershipMessage('+JSON.stringify(mState)+','+JSON.stringify(summary)+')');
  assert.match(text,/Online: \*\*Unavailable\*\*/);
  assert.doesNotMatch(text,/Membership & Tenure|Longest Serving|Newest Drivers|3y\+/);

  const dashboard=sandbox('leadership-dashboard.js');
  const data={
    driver:mState,loa:{leaves:[]},driverSummary:summary,
    driverWeekly:{publishedWeeks:[]},driverReports:{monthlyReports:[]},
    managementWeekly:{publishedWeeks:[]},managementMonthly:{monthlyReports:[]},
    hr:{reviews:[]},staffSummary:{currentStaff:0},
    eventReports:{lastSnapshot:[]}
  };
  const driver=dashboard.run('buildDriver('+JSON.stringify(data)+')');
  const management=dashboard.run('buildManagement('+JSON.stringify(data)+',{}, {}, {}, {})');
  const driverFields=JSON.stringify(driver.fields);
  const managementFields=JSON.stringify(management.fields);
  assert.match(driverFields,/Online \*\*Unavailable\*\*/);
  assert.match(managementFields,/Online \*\*Unavailable\*\*/);
  assert.doesNotMatch(driverFields,/Tenure: <1m/);
});

test('Driver LOA marks active leave and historical leave time is excluded from inactivity', () => {
  const s = sandbox('driver-loa.js');

  const activeLeave = s.run(`evaluateWithLeave({
    tmpId:10,
    current:true,
    firstObservedAt:'${isoDaysAgo(60)}',
    joinDate:'${isoDaysAgo(60)}',
    lastOnlineSeenAt:'${isoDaysAgo(20)}'
  }, [{
    tmpId:10,
    startAt:'${isoDaysAgo(2)}',
    endAt:'${new Date(Date.now() + 2 * 86400000).toISOString()}',
    closedAt:null
  }])`);
  assert.equal(activeLeave.level, 'Approved Leave');
  assert.equal(activeLeave.basis, 'approved-leave');

  // 20 calendar days inactive minus a seven-day approved leave = 13 effective days.
  // That must remain Info and must not incorrectly escalate to Attention.
  const adjusted = s.run(`evaluateWithLeave({
    tmpId:11,
    current:true,
    firstObservedAt:'${isoDaysAgo(90)}',
    joinDate:'${isoDaysAgo(90)}',
    lastOnlineSeenAt:'${isoDaysAgo(20)}'
  }, [{
    tmpId:11,
    startAt:'${isoDaysAgo(18)}',
    endAt:'${isoDaysAgo(11)}',
    closedAt:null
  }])`);
  assert.equal(adjusted.level, 'Info');
  assert.ok(adjusted.inactiveDays >= 12 && adjusted.inactiveDays <= 13);
  assert.match(adjusted.basis, /loa-adjusted/);
});

test('Entering approved leave clears old inactivity alert state and prevents false Restored alerts', () => {
  const s = sandbox('driver-loa.js');
  const future = new Date(Date.now() + 3 * 86400000).toISOString();

  const result = s.run(`(() => {
    const management = {
      updatedAt: new Date().toISOString(),
      drivers: [{
        tmpId:21,
        username:'Test Driver',
        current:true,
        firstObservedAt:'${isoDaysAgo(60)}',
        joinDate:'${isoDaysAgo(60)}',
        lastOnlineSeenAt:'${isoDaysAgo(20)}',
        activityLevel:'Attention',
        lastActivityAlertLevel:'Attention',
        lastActivityAlertAt:'${isoDaysAgo(1)}'
      }]
    };
    const loa = {leaves:[{
      tmpId:21,
      startAt:'${isoDaysAgo(1)}',
      endAt:'${future}',
      closedAt:null
    }]};
    applyLeaveToManagement(management, loa);
    return management.drivers[0];
  })()`);

  assert.equal(result.activityLevel, 'Approved Leave');
  assert.equal(result.lastActivityAlertLevel, null);
  assert.equal(result.lastActivityAlertAt, null);
});

test('Driver Status Alerts deduplicate thresholds and only restore after real Active state', () => {
  const s = sandbox('driver-status-alerts.js');

  assert.equal(s.run(`pendingType({current:true,activityLevel:'Info',lastActivityAlertLevel:null})`), 'Info');
  assert.equal(s.run(`pendingType({current:true,activityLevel:'Info',lastActivityAlertLevel:'Info'})`), null);
  assert.equal(s.run(`pendingType({current:true,activityLevel:'Attention',lastActivityAlertLevel:'Info'})`), 'Attention');
  assert.equal(s.run(`pendingType({current:true,activityLevel:'HR Review',lastActivityAlertLevel:'Attention'})`), 'HR Review');
  assert.equal(s.run(`pendingType({current:true,activityLevel:'Active',lastActivityAlertLevel:'HR Review'})`), 'Restored');
  assert.equal(s.run(`pendingType({current:true,activityLevel:'Approved Leave',lastActivityAlertLevel:null})`), null);
  assert.equal(s.run(`pendingType({current:false,activityLevel:'HR Review',lastActivityAlertLevel:null})`), null);
});

test('Public Driver Updates use the Kings banner and announce only full departures', () => {
  const s = sandbox('driver-updates.js');
  const joined = s.run(`buildDriverUpdateEmbed('joined', {tmpId:123,username:'New Driver',membershipRole:'trial'})`);
  const promotion = s.run(`buildDriverUpdateEmbed('promoted', {tmpId:123,username:'New Driver',membershipRole:'driver'})`);
  const departure = s.run(`buildDriverUpdateEmbed('departed', {tmpId:123,username:'Example Driver'})`);

  assert.equal(joined.image.url, 'https://i.postimg.cc/9M1hrDM5/Kings-Logistics-Banner-1920px-1080px.png');
  assert.equal(promotion.image.url, joined.image.url);
  assert.equal(departure.image.url, joined.image.url);
  assert.equal(joined.color, 0x182DFF);
  assert.match(joined.description, /New Driver/);
  assert.match(promotion.title, /Congratulations/);
  assert.match(departure.description, /is no longer part of \*\*Kings Logistics\*\*/);
  assert.doesNotMatch(departure.description, /role removed|no longer holds|role taken away/i);

  const source = require('node:fs').readFileSync(
    require('node:path').resolve(__dirname, '..', 'driver-updates.js'), 'utf8'
  );
  assert.match(source, /planKingsDepartures\(/);
  assert.match(source, /guildRoles: roles/);
  assert.match(source, /appendAnonymousEvents\(history, "leave"/);
});

test('Driver Updates use verified Discord IDs and allow only that one member mention', async () => {
  const id = '123456789012345678';
  const driver = {
    discordUserId: id, tmpId: 123, username: '@everyone **Example**', membershipRole: 'trial'
  };
  const s = sandbox('driver-updates.js', {
    env: { DRIVER_UPDATES_WEBHOOK_URL: 'https://example.invalid/driver-webhook' },
    fetch: async () => new Response(null, {status: 204})
  });

  for (const type of ['joined', 'promoted', 'departed']) {
    const payload = s.run('buildDriverUpdatePayload('+JSON.stringify(type)+','+JSON.stringify(driver)+')');
    assert.equal(payload.content, '<@'+id+'>', 'A true user mention must be in message content');
    assert.match(payload.embeds[0].description, new RegExp('<@'+id+'>'));
    assert.match(payload.embeds[0].description, /truckersmp\.com\/user\/123/);
    assert.deepEqual(JSON.parse(JSON.stringify(payload.allowed_mentions)), {parse: [], users:[id]});
    await s.run('sendDiscordMessage(buildDriverUpdatePayload('+JSON.stringify(type)+','+JSON.stringify(driver)+'))');
    const sent = JSON.parse(s.calls[s.calls.length-1].options.body);
    assert.equal(sent.content, '<@'+id+'>');
    assert.deepEqual(sent.allowed_mentions,{parse:[],users:[id]});
    assert.equal(sent.embeds.length,1);
  }

  const withoutId = s.run('buildDriverUpdatePayload("joined",'+JSON.stringify({tmpId:123, username:'Some Driver'})+')');
  assert.equal(withoutId.content,undefined);
  assert.match(withoutId.embeds[0].description,/truckersmp\.com\/user\/123/);
  assert.deepEqual(JSON.parse(JSON.stringify(withoutId.allowed_mentions)),{parse:[],users:[]});

  const unsafeId = s.run('buildDriverUpdatePayload("joined",'+JSON.stringify({discordUserId:'@everyone',tmpId:123,username:'Unsafe Name'})+')');
  assert.equal(unsafeId.content,undefined);
  assert.doesNotMatch(unsafeId.embeds[0].description,/<@/);
  assert.deepEqual(JSON.parse(JSON.stringify(unsafeId.allowed_mentions)),{parse:[],users:[]});

  await s.run('sendDiscordMessage({content:"@everyone",allowed_mentions:{parse:["everyone","roles"],users:["'+id+'"]}})');
  const forged = JSON.parse(s.calls[s.calls.length-1].options.body);
  assert.deepEqual(forged.allowed_mentions,{parse:[],users:[]},'Never honor externally supplied broad mentions');
});

test('Full Kings departure requires no remaining Kings Discord role, not TruckersMP exit', () => {
  const s = sandbox('driver-updates.js');
  const former = {discordUserId:'100100100100100100',tmpId:123,username:'Example',membershipRole:'driver'};
  const roles = [
    {id:'10',name:'Kings Driver'},
    {id:'11',name:'Kings Trial'},
    {id:'12',name:'Kings Supporter'},
    {id:'13',name:'Team Lead'},
    {id:'14',name:'English'},
    {id:'15',name:'Notification Updates'},
    {id:'16',name:'CEO'},
    {id:'17',name:'1 Year with Kings'}
  ];
  const check = guildRoles => s.run(`isConfirmedKingsDeparture(${JSON.stringify(former)}, ${JSON.stringify([{user:{id:former.discordUserId},roles:guildRoles}])}, ${JSON.stringify(roles)})`);

  assert.equal(check(['10']), false);
  assert.equal(check(['11']), false);
  assert.equal(check(['12']), false);
  assert.equal(check(['13']), false);
  assert.equal(check(['16']), false);
  assert.equal(check(['17']), false);
  assert.equal(check(['14','15']), true, 'Only non-Kings language/notification roles remain');
  assert.equal(check([]), true, 'All Kings roles removed but still in the Kings Discord');
  assert.equal(check(['14','999']), null, 'Unknown role IDs must fail closed');
  assert.equal(s.run(`isConfirmedKingsDeparture(${JSON.stringify(former)}, [], ${JSON.stringify(roles)})`), true, 'Leaving the Kings Discord also means no Kings roles');
  assert.equal(s.run(`isConfirmedKingsDeparture(${JSON.stringify(former)}, [{user:{id:'100100100100100100'},roles:[]}], [])`), null, 'Missing guild roles must not be treated as a departure');
});

test('Former Driver with Staff role remains tracked until their last Kings role disappears', () => {
  const s = sandbox('driver-updates.js');
  const former = {discordUserId:'100100100100100100',tmpId:123,username:'Former Driver',membershipRole:'driver'};
  const roles=[{id:'10',name:'Kings Driver'},{id:'13',name:'Team Lead'},{id:'14',name:'English'}];
  const member = roleIds => [{user:{id:former.discordUserId},roles:roleIds}];
  const evaluate = (pending,newLeft,discordMembers,active=[]) =>
    s.run(`planKingsDepartures(${JSON.stringify(pending)}, ${JSON.stringify(newLeft)}, ${JSON.stringify(active)}, ${JSON.stringify(discordMembers)}, ${JSON.stringify(roles)})`);

  const retained=evaluate([], [former], member(['13','14']));
  assert.equal(retained.departures.length,0);
  assert.equal(retained.pending.length,1);
  assert.equal(retained.pending[0].noKingsRoleChecks,0);

  const firstEmpty=evaluate(retained.pending,[],member(['14']));
  assert.equal(firstEmpty.departures.length,0);
  assert.equal(firstEmpty.pending[0].noKingsRoleChecks,1);

  const restored=evaluate(firstEmpty.pending,[],member(['13','14']));
  assert.equal(restored.pending[0].noKingsRoleChecks,0, 'A remaining Kings role resets the confirmation');

  const nextEmpty=evaluate(restored.pending,[],member([]));
  assert.equal(nextEmpty.departures.length,0);
  assert.equal(nextEmpty.pending[0].noKingsRoleChecks,1);

  const final=evaluate(nextEmpty.pending,[],member([]));
  assert.equal(final.departures.length,1);
  assert.equal(final.pending.length,0);

  const returned=evaluate(retained.pending,[],member(['10','13']),[former]);
  assert.equal(returned.pending.length,0, 'Rejoined Driver should not get a departure');
  assert.equal(returned.departures.length,0);
});

test('Kings departure planning defers unknown role status, without public announcements', () => {
  const s = sandbox('driver-updates.js');
  const former={discordUserId:'100100100100100100',tmpId:123,username:'Former Driver'};
  const pending=[{...former,noKingsRoleChecks:1}];
  const r=s.run(`planKingsDepartures(${JSON.stringify(pending)},[],[],[{user:{id:'100100100100100100'},roles:['999']}],[{id:'10',name:'Kings Driver'}])`);
  assert.equal(r.departures.length,0);
  assert.equal(r.pending[0].noKingsRoleChecks,0);
});

test('Single Driver membership removal waits for a second matching poll before publication', () => {
  const s = sandbox('driver-updates.js');
  const oldDrivers = Array.from({length:8},(_,i)=>({discordUserId:String(100+i),tmpId:i+1}));
  const currentDrivers = oldDrivers.slice(0,7);
  const changes = {left:[oldDrivers[7]]};
  const first = s.run(`destructiveChangeConfirmed(${JSON.stringify(oldDrivers)},${JSON.stringify(currentDrivers)},${JSON.stringify(changes)})`);
  assert.equal(first, false);
  assert.ok(s.files.has('data/driver-change-guard.json'));
  const second = s.run(`destructiveChangeConfirmed(${JSON.stringify(oldDrivers)},${JSON.stringify(currentDrivers)},${JSON.stringify(changes)})`);
  assert.equal(second, true);
});

test('Trial/Driver role transitions do not create a membership departure', () => {
  const s=sandbox('driver-updates.js');
  const result=s.run(`compareDiscordDrivers(
    [{discordUserId:'100',membershipRole:'trial',username:'Promoted'},
     {discordUserId:'200',membershipRole:'driver',username:'Downgraded'}],
    [{discordUserId:'100',membershipRole:'driver',username:'Promoted'},
     {discordUserId:'200',membershipRole:'trial',username:'Downgraded'}]
  )`);
  assert.equal(result.left.length,0);
  assert.equal(result.joined.length,0);
  assert.equal(result.transitions.length,2);
  assert.equal(result.transitions.filter(t=>t.oldMembershipRole==='trial'&&t.membershipRole==='driver').length,1);
});

test('Driver Updates detects join, leave and rename by stable TruckersMP ID', () => {
  const s = sandbox('driver-updates.js');
  const result = s.run(`compareMembers(
    [
      {tmpId:1,username:'Same'},
      {tmpId:2,username:'Old Name'},
      {tmpId:3,username:'Leaving'}
    ],
    [
      {tmpId:1,username:'Same'},
      {tmpId:2,username:'New Name'},
      {tmpId:4,username:'Joining'}
    ]
  )`);

  assert.deepEqual([...result.joined].map(x => x.tmpId), [4]);
  assert.deepEqual([...result.left].map(x => x.tmpId), [3]);
  assert.equal(result.renamed.length, 1);
  assert.equal(result.renamed[0].tmpId, 2);
  assert.equal(result.renamed[0].oldUsername, 'Old Name');
  assert.equal(result.renamed[0].newUsername, 'New Name');
});

test('Driver Updates rejects catastrophic roster loss and requires confirmation for significant leave waves', () => {
  const s = sandbox('driver-updates.js');

  assert.throws(
    () => s.run(`validateMemberChange(Array.from({length:20},(_,i)=>({tmpId:i+1})), Array.from({length:9},(_,i)=>({tmpId:i+1})))`),
    /untrusted API snapshot/
  );

  const first = s.run(`destructiveChangeConfirmed(
    Array.from({length:20},(_,i)=>({tmpId:i+1})),
    Array.from({length:17},(_,i)=>({tmpId:i+1})),
    {left:[{tmpId:18},{tmpId:19},{tmpId:20}]}
  )`);
  assert.equal(first, false);
  assert.ok(s.files.has('data/driver-change-guard.json'));

  const second = s.run(`destructiveChangeConfirmed(
    Array.from({length:20},(_,i)=>({tmpId:i+1})),
    Array.from({length:17},(_,i)=>({tmpId:i+1})),
    {left:[{tmpId:18},{tmpId:19},{tmpId:20}]}
  )`);
  assert.equal(second, true);
  assert.equal(s.files.has('data/driver-change-guard.json'), false);
});

test('Driver public update embeds escape markdown supplied by usernames', () => {
  const s = sandbox('driver-updates.js');
  const joined = s.run(`buildDriverUpdateEmbed('joined', {tmpId:123,username:'@everyone **Driver**',membershipRole:'trial'})`);
  const departed = s.run(`buildDriverUpdateEmbed('departed', {tmpId:123,username:'@here _Driver_'})`);

  assert.match(joined.description, /truckersmp\.com\/user\/123/);
  assert.match(departed.description, /truckersmp\.com\/user\/123/);
  assert.match(joined.description, /\\\*\\\*Driver\\\*\\\*/);
  assert.match(departed.description, /\\_Driver\\_/);
});

test('Loyalty workflow never publishes Leadership achievements while Driver Updates congratulations remain', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/driver-achievements.yml'), 'utf8');
  const updates = fs.readFileSync(path.join(__dirname, '../driver-updates.js'), 'utf8');
  const leadership = fs.readFileSync(path.join(__dirname, '../driver-leadership-reports.js'), 'utf8');
  const preflight = workflow.indexOf('- name: Preflight full Kings Driver Loyalty sync');
  const roleSync = workflow.indexOf('- name: Sync Driver Loyalty Discord roles');
  assert.ok(preflight >= 0 && roleSync > preflight, 'Daily role sync and safe preflight must remain');
  assert.doesNotMatch(workflow, /run: node driver-achievements\.js|Update Driver Achievements/);
  assert.match(workflow, /run: node driver-loyalty-roles\.js/);
  assert.match(workflow, /if \[ "\$GITHUB_EVENT_NAME" = "schedule" \]; then\s+MODE="dry-run"/);
  assert.match(workflow, /if \[ "\$GITHUB_EVENT_NAME" = "workflow_dispatch" \] && \[ "\$REQUESTED_MODE" = "live" \]; then\s+MODE="live"/);
  assert.match(workflow, /Verified original Kings joining dates/);
  assert.match(workflow, /Drivers awaiting original Kings registration/);
  assert.doesNotMatch(workflow, /No linked\/public Discord|TruckersMP profile errors/);
  assert.match(updates, /buildDriverUpdatePayload\('joined', member\)/);
  assert.match(updates, /buildDriverUpdatePayload\('promoted', member\)/);
  assert.doesNotMatch(leadership, /### 🕒 Membership & Tenure|data\.tenure\.averageDays/);
  assert.match(leadership, /### 🚛 Driver Development/);
});


test('legacy TMP achievement messages cannot claim automatic loyalty roles or wrong Kings joining dates', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '../driver-achievements.js'), 'utf8');
  assert.match(source, /original Management-verified Kings joining date/);
  assert.match(source, /Loyalty role changes are processed separately and require authorization/);
  assert.doesNotMatch(source, /also receive their Discord Loyalty roles automatically/);
});

test('Driver Achievements handles month-end and leap-year anniversaries', () => {
  const s = sandbox('driver-achievements.js');

  const febLeap = s.run(`earnedDate(new Date('2024-01-31T12:00:00.000Z'), ACHIEVEMENTS.find(x => x.id === '1m')).toISOString()`);
  assert.equal(febLeap, '2024-02-29T12:00:00.000Z');

  const leapYear = s.run(`earnedDate(new Date('2024-02-29T12:00:00.000Z'), ACHIEVEMENTS.find(x => x.id === '1y')).toISOString()`);
  assert.equal(leapYear, '2025-02-28T12:00:00.000Z');
});

test('Driver Achievements baseline and rejoin logic never retroactively spams old milestones', () => {
  const s = sandbox('driver-achievements.js');
  const oldJoin = isoDaysAgo(400);
  const recentJoin = isoDaysAgo(2);

  const first = s.run(`(() => {
    const state = emptyState();
    const alerts = syncState(state, [{tmpId:31,username:'Baseline',current:true,joinDate:'${oldJoin}'}], true);
    return {alerts, record:state.drivers[0]};
  })()`);
  assert.equal(first.alerts.length, 0);
  assert.ok(first.record.achievements.length > 0);
  assert.ok(first.record.achievements.every(item => item.retroactive === true));

  const rejoin = s.run(`(() => {
    const state = {version:1,mode:'recognition-only',drivers:[{
      tmpId:31,
      joinDate:'${oldJoin}',
      current:true,
      achievements:[{id:'1y',earnedAt:'${isoDaysAgo(35)}',recognizedAt:'${isoDaysAgo(34)}',retroactive:false}]
    }]};
    const alerts = syncState(state, [{tmpId:31,username:'Rejoined',current:true,joinDate:'${recentJoin}'}], false);
    return {alerts, record:state.drivers[0]};
  })()`);
  assert.equal(rejoin.alerts.length, 0);
  assert.equal(rejoin.record.achievements.length, 0);
  assert.equal(rejoin.record.current, true);
});

test('Driver Achievements sends only genuinely newly earned milestones and summary tracks current drivers', () => {
  const s = sandbox('driver-achievements.js');
  const join = isoDaysAgo(40);

  const result = s.run(`(() => {
    const state = {version:1,mode:'recognition-only',drivers:[{
      tmpId:41,
      joinDate:'${join}',
      current:true,
      achievements:[]
    }]};
    const drivers = [{tmpId:41,username:'Milestone Driver',current:true,joinDate:'${join}'}];
    const alerts = syncState(state, drivers, false);
    const summary = buildSummary(state, drivers);
    return {alerts, summary, record:state.drivers[0]};
  })()`);

  assert.equal(result.alerts.length, 1);
  assert.equal(result.alerts[0].id, '1m');
  assert.equal(result.record.achievements.length, 1);
  assert.equal(result.record.achievements[0].retroactive, false);
  assert.equal(result.summary.currentDrivers, 1);
  assert.equal(result.summary.trackedCurrentDrivers, 1);
  assert.equal(result.summary.counts['1m'], 1);
});


test('Kings Loyalty uses recorded Kings dates and full Kings Driver role only', () => {
  const { sandbox } = require('./sandbox.cjs');
  const s=sandbox('driver-loyalty-roles.js');
  const roles=[
    {id:'1204836048845410405',name:'| Kings Driver',permissions:'0',position:5},
    {id:'11',name:'── Driver Loyalty ──',permissions:'0',position:4},
    {id:'12',name:'| 1 Month with Kings',permissions:'0',position:4},
    {id:'13',name:'| 3 Months with Kings',permissions:'0',position:4},
    {id:'14',name:'| 6 Months with Kings',permissions:'0',position:4},
    {id:'15',name:'| 1 Year with Kings',permissions:'0',position:4},
    {id:'16',name:'| 2 Years with Kings',permissions:'0',position:4},
    {id:'17',name:'| 3 Years with Kings',permissions:'0',position:4},
    {id:'18',name:'| 4 Years with Kings',permissions:'0',position:4},
    {id:'19',name:'| 5 Years with Kings',permissions:'0',position:4}
  ];
  const members=[
    {user:{id:'100',bot:false},roles:['1204836048845410405'],joined_at:'2026-07-31T12:00:00.000Z'},
    {user:{id:'101',bot:false},roles:['1204836048845410405','11','12'],joined_at:'2026-09-15T12:00:00.000Z'},
    {user:{id:'102',bot:false},roles:['1204836048845410405'],joined_at:'2026-10-30T12:00:00.000Z'},
    {user:{id:'103',bot:false},roles:['1204836048845410405','11','14'],joined_at:'2023-10-01T12:00:00.000Z'},
    {user:{id:'104',bot:false},roles:['20'],joined_at:'2023-01-01T00:00:00.000Z'},
    {user:{id:'105',bot:false},roles:[],joined_at:'2023-01-01T00:00:00.000Z'},
    {user:{id:'106',bot:false},roles:['1204836048845410405','11','13'],joined_at:null},
    {user:{id:'107',bot:false},roles:['11','15'],joined_at:'2023-01-01T00:00:00.000Z'},
    {user:{id:'108',bot:true},roles:['1204836048845410405'],joined_at:'2023-01-01T00:00:00.000Z'}
  ];
  const managed=s.run('resolveManagedRoles('+JSON.stringify(roles)+')');
  const records=members.filter(m=>['100','101','102','103'].includes(m.user.id)).map(m=>[m.user.id,m.joined_at]);
  // Use explicit private register dates; guild joined_at is intentionally ignored.
  members[0].joined_at='2026-10-30T00:00:00Z';
  const plan=s.run('planDiscordLoyalty('+JSON.stringify(members)+',resolveManagedRoles('+JSON.stringify(roles)+'),new Date("2026-11-01T15:00:00.000Z"),{enabled:true,records:new Map('+JSON.stringify(records)+'.map(([id,date])=>[id,new Date(date)]))})');
  assert.equal(managed.driver.id,'1204836048845410405');
  assert.equal(plan.stats.currentDrivers,5);
  assert.equal(plan.stats.missingJoinDate,0);
  assert.equal(plan.stats.unregisteredDrivers,1);
  assert.equal(plan.stats.nonDriverCleanupCandidates,1);
  assert.equal(plan.stats.eligibleForLoyaltyTier,3);
  assert.equal(plan.changes.find(c=>c.userId==='100').tier,'3m');
  assert.ok(plan.changes.find(c=>c.userId==='100').add.includes('13'));
  assert.equal(plan.changes.find(c=>c.userId==='101'),undefined,'Correct existing 1-month tier requires no mutation');
  assert.ok(plan.changes.find(c=>c.userId==='102')===undefined);
  assert.equal(plan.changes.find(c=>c.userId==='103').tier,'3y');
  assert.ok(plan.changes.find(c=>c.userId==='103').remove.includes('14'));
  assert.ok(plan.changes.find(c=>c.userId==='107').remove.includes('15'));
  assert.ok(!plan.changes.some(c=>['104','105','106','108'].includes(c.userId)));
});

test('Kings Loyalty fails closed on missing/ambiguous Driver roles, dangerous rewards, or incomplete guild data', () => {
  const s=sandbox('driver-loyalty-roles.js');
  const roles=[
    {id:'1204836048845410405',name:'| Kings Driver',permissions:'0'},
    {id:'11',name:'Driver Loyalty',permissions:'0'},
    ...[
      '1 Month with Kings','3 Months with Kings','6 Months with Kings',
      '1 Year with Kings','2 Years with Kings','3 Years with Kings',
      '4 Years with Kings','5 Years with Kings'
    ].map((name,i)=>({id:String(20+i),name,permissions:'0'}))
  ];
  const plan=(people,available=roles)=>s.run(
    'planDiscordLoyalty('+JSON.stringify(people)+',resolveManagedRoles('+JSON.stringify(available)+'),new Date("2026-11-01T15:00:00.000Z"),{enabled:true,records:new Map([["100",new Date("2026-08-01T00:00:00Z")]])})');
  const one={user:{id:'100',bot:false},roles:['1204836048845410405'],joined_at:'2026-08-01T00:00:00Z'};
  assert.throws(()=>plan([]),/missing or empty/);
  assert.throws(()=>plan([one,one]),/Duplicate Discord member/);
  assert.throws(()=>plan([{user:{id:'100'},joined_at:'2025-01-01T00:00:00Z'}]),/Incomplete Discord/);
  assert.throws(()=>plan([one],roles.filter(r=>r.id!=='1204836048845410405')),/Authoritative Kings Driver role/);
  assert.equal(s.run('resolveManagedRoles('+JSON.stringify([...roles,{id:'99',name:'━━ Kings Drivers ━━'}])+').driver.id'), '1204836048845410405', 'Separator role must never be treated as full Kings Driver');
  assert.throws(()=>plan([one],roles.filter(r=>r.name!=='5 Years with Kings')),/exactly one Discord role/);
  assert.throws(()=>plan([one],roles.map(r=>r.name==='1 Month with Kings'?{...r,permissions:String(1n<<3n)}:r)),/dangerous permissions/);
  const over=[one,...Array.from({length:26},(_,i)=>({
    user:{id:String(200+i),bot:false},roles:['20'],joined_at:'2026-01-01T00:00:00Z'
  }))];
  assert.throws(()=>plan(over),/manual review required/);
});

test('Kings Loyalty month and year anniversaries handle end of month and leap years', () => {
  const s=sandbox('driver-loyalty-roles.js');
  assert.equal(s.run('addMonthsUTC(new Date("2026-01-31T14:00:00Z"),1).toISOString()'),'2026-02-28T14:00:00.000Z');
  assert.equal(s.run('addYearsUTC(new Date("2024-02-29T14:00:00Z"),1).toISOString()'),'2025-02-28T14:00:00.000Z');
  assert.equal(s.run('addYearsUTC(new Date("2024-02-29T14:00:00Z"),4).toISOString()'),'2028-02-29T14:00:00.000Z');
});


test('Loyalty Discord integration: dry-run cannot mutate and live touches cosmetic tier roles only', async () => {
  const {sandbox}=require('./sandbox.cjs');
  const guildId='1114967437788577792';
  const botId='999000000000000001';
  const botRole='999000000000000002';
  const roleNames=[
    '1 Month with Kings','3 Months with Kings','6 Months with Kings',
    '1 Year with Kings','2 Years with Kings','3 Years with Kings',
    '4 Years with Kings','5 Years with Kings'
  ];
  const tierRoles=roleNames.map((name,i)=>({id:String(210+i),name,permissions:'0',position:5}));
  const roles=[
    {id:guildId,name:'@everyone',permissions:'0',position:0},
    {id:botRole,name:'Kings Systems',permissions:String(1n<<28n),position:100},
    {id:'1204836048845410405',name:'Kings Driver',permissions:'0',position:10},
    {id:'201',name:'Driver Loyalty',permissions:'0',position:6},
    {id:'299',name:'Kings Staff',permissions:'0',position:9},
    ...tierRoles
  ];
  const before = new Date(Date.now()-400*24*3600*1000).toISOString();
  const yesterday = new Date(Date.now()-24*3600*1000).toISOString();
  const members=[
    {user:{id:'100000000000000001',bot:false},roles:['1204836048845410405'],joined_at:before},
    {user:{id:'100000000000000002',bot:false},roles:['1204836048845410405'],joined_at:yesterday},
    {user:{id:'100000000000000003',bot:false},roles:['299','201','210'],joined_at:before},
    {user:{id:'100000000000000004',bot:false},roles:['299'],joined_at:before},
    {user:{id:botId,bot:true},roles:[botRole],joined_at:before}
  ];
  const transport=async(url,options={})=>{
    const route=url.replace('https://discord.com/api/v10','');
    const method=String(options.method||'GET').toUpperCase();
    if(method!=='GET')return new Response(null,{status:204});
    if(route==='/users/@me')return new Response(JSON.stringify({id:botId}),{status:200});
    if(route==='/guilds/'+guildId+'/roles')return new Response(JSON.stringify(roles),{status:200});
    if(route==='/guilds/'+guildId+'/channels')return new Response(JSON.stringify([]),{status:200});
    if(route==='/guilds/'+guildId+'/members/'+botId)return new Response(JSON.stringify(members[4]),{status:200});
    if(route.startsWith('/guilds/'+guildId+'/members?'))return new Response(JSON.stringify(members),{status:200});
    throw new Error('Unexpected Discord API path '+url);
  };

  const dry=sandbox('driver-loyalty-roles.js',{fetch:transport});
  await assert.rejects(dry.run('main()'),/private original Kings joining-date register is unavailable/);
  assert.equal(dry.calls.filter(x=>(x.options.method||'GET')!=='GET').length,0);
  assert.equal(dry.files.has('data/driver-loyalty-roles-summary.json'),false,'No aggregate plan from unverified Discord join dates');
  assert.equal(dry.files.has('data/driver-loyalty-roles.json'),false,'Old identity mappings are not rewritten');

  // Manual live mode must never fall back to Discord guild joined_at.
  const rejectedLive=sandbox('driver-loyalty-roles.js',{
    env:{DRIVER_LOYALTY_ROLE_MODE:'live'},fetch:transport
  });
  await assert.rejects(rejectedLive.run('main()'),/private original Kings joining-date register is unavailable/);
  assert.equal(rejectedLive.calls.filter(x=>(x.options.method||'GET')!=='GET').length,0);

  // Positive mutation coverage uses an explicitly authorized private Kings
  // joining-date register, with separate confirmation for the two planned
  // managed Loyalty-role removals. No real Discord writes are performed.
  const managed={
    driver:roles.find(role=>role.id==='1204836048845410405'),
    umbrella:roles.find(role=>role.id==='201'),
    tiers:tierRoles.map((role,i)=>({
      id:['1m','3m','6m','1y','2y','3y','4y','5y'][i],
      role,
      ...(i<3?{months:[1,3,6][i]}:{years:i-2})
    })),
    ids:['201',...tierRoles.map(role=>role.id)]
  };
  const registerExpr=`{enabled:true,records:new Map([
    ['100000000000000001',new Date('${before}')],
    ['100000000000000002',new Date('${yesterday}')]
  ])}`;
  const live=sandbox('driver-loyalty-roles.js',{
    env:{DRIVER_LOYALTY_ROLE_MODE:'live'},fetch:transport
  });
  const stats=await live.run(`(async()=>{
    const register=${registerExpr};
    const p=planDiscordLoyalty(${JSON.stringify(members)},${JSON.stringify(managed)},new Date(),register);
    ensureLiveMutationAuthorized(p,register,'live','confirmed');
    for(const change of p.changes) await applyRolePlan(change);
    return p.stats;
  })()`);
  assert.equal(stats.currentDrivers,2);
  assert.equal(stats.roleRemovals,2);
  const changes=live.calls.filter(x=>(x.options.method||'GET')!=='GET');
  assert.ok(changes.length>0);
  assert.ok(changes.some(x=>x.url.includes('/100000000000000001/roles/')));
  assert.ok(changes.some(x=>x.url.includes('/100000000000000003/roles/')));
  assert.ok(changes.every(x=>!x.url.includes('/100000000000000004/')));
  assert.ok(changes.every(x=>/\/roles\/(201|21[0-7])$/.test(x.url)),'Never mutate Driver, Staff or other Kings roles');
  assert.ok(!changes.some(x=>x.url.endsWith('/roles/1204836048845410405')));
  assert.equal(live.files.has('data/driver-loyalty-roles.json'),false);

});


test('Management Loyalty register accepts D.M.YYYY and rejects invalid or ambiguous records', () => {
  const { parseRecord } = require('../driver-loyalty-register.js');
  const now=new Date('2026-11-18T20:00:00Z');
  const parsed=parseRecord('id: 123456789012345678\ndatum: 2.2.2020',now);
  assert.equal(parsed.userId,'123456789012345678');
  assert.equal(parsed.joinedAt.toISOString(),'2020-02-02T00:00:00.000Z');
  assert.equal(parseRecord('Information for Management'),null);
  for(const invalid of [
    'id: 12345\ndatum: 2.2.2020',
    'id: 123456789012345678\ndatum: 31.2.2020',
    'id: 123456789012345678\ndatum: 1.1.2030',
    'id: 123456789012345678\ndatum: 2020-02-02',
    'id: @everyone\ndatum: 2.2.2020'
  ]) assert.throws(()=>parseRecord(invalid,now),/Invalid/);
});

test('Private Kings register allows only Management channel access and staff-authored records', async () => {
  const {loadRegister} = require('../driver-loyalty-register.js');
  const guild='1114967437788577792', owner='999000000000000001', bot='999000000000000002';
  const manager='999000000000000003', outsider='999000000000000004', driver='999000000000000005';
  const view='1024';
  const roles=[
    {id:guild,name:'@everyone',permissions:'0'},
    {id:'100',name:'| Kings Management',permissions:'0'},
    {id:'200',name:'| Kings Driver',permissions:'0'},
    {id:'300',name:'Community',permissions:'0'}
  ];
  const members=[
    {user:{id:manager,bot:false},roles:['100']},
    {user:{id:outsider,bot:false},roles:['300']},
    {user:{id:driver,bot:false},roles:['200']}
  ];
  const channel={
    id:'999000000000000006',guild_id:guild,type:0,name:'driver-loyalty-records',
    permission_overwrites:[
      {id:guild,type:0,deny:view,allow:'0'},
      {id:'100',type:0,deny:'0',allow:view}
    ]
  };
  let msgs=[{id:'999000000000000099',author:{id:manager},content:'id: '+driver+'\ndatum: 2.2.2020'}];
  const transport=async route=>{
    if(route==='/guilds/'+guild+'/channels')return [channel];
    if(route==='/guilds/'+guild)return {owner_id:owner};
    if(route.startsWith('/channels/'+channel.id+'/messages?'))return msgs;
    throw Error('Unexpected request '+route);
  };
  const read=()=>loadRegister(transport,guild,roles,members,bot);
  const good=await read();
  assert.equal(good.enabled,true);
  assert.equal(good.records.get(driver).toISOString(),'2020-02-02T00:00:00.000Z');
  msgs=[{...msgs[0],author:{id:outsider}}];
  await assert.rejects(read(),/non-Management/);
  msgs=[{id:'999000000000000098',author:{id:manager},content:'id: '+driver+'\ndatum: 3.2.2020'},
        {id:'999000000000000097',author:{id:manager},content:'id: '+driver+'\ndatum: 2.2.2020'}];
  await assert.rejects(read(),/Duplicate Loyalty/);
  msgs=[];
  channel.permission_overwrites[0].deny='0';
  await assert.rejects(read(),/deny View Channel/);
  channel.permission_overwrites[0].deny=view;
  channel.permission_overwrites.push({id:'300',type:0,deny:'0',allow:view});
  await assert.rejects(read(),/non-Management role/);
});

test('Manual Kings join date overrides Discord join date only for recorded full Drivers', () => {
  const s=sandbox('driver-loyalty-roles.js');
  const roles=[
    {id:'1204836048845410405',name:'Kings Driver',permissions:'0'},
    {id:'11',name:'Driver Loyalty',permissions:'0'},
    ...['1 Month with Kings','3 Months with Kings','6 Months with Kings',
      '1 Year with Kings','2 Years with Kings','3 Years with Kings',
      '4 Years with Kings','5 Years with Kings']
      .map((name,i)=>({id:String(20+i),name,permissions:'0'}))
  ];
  const registered='123456789012345678', unregistered='123456789012345679', trial='123456789012345680';
  const members=[
    {user:{id:registered,bot:false},roles:['1204836048845410405'],joined_at:'2026-10-01T00:00:00Z'},
    {user:{id:unregistered,bot:false},roles:['1204836048845410405','11','20'],joined_at:'2024-01-01T00:00:00Z'},
    {user:{id:trial,bot:false},roles:['11','22'],joined_at:'2024-01-01T00:00:00Z'}
  ];
  const expr='planDiscordLoyalty('+JSON.stringify(members)+',resolveManagedRoles('+JSON.stringify(roles)+'),'
    +'new Date("2026-11-18T12:00:00Z"), {enabled:true, records:new Map([["'
    +registered+'",new Date("2020-02-02T00:00:00Z")]])})';
  const plan=s.run(expr);
  assert.equal(plan.stats.currentDrivers,2);
  assert.equal(plan.stats.registeredKingsDates,1);
  assert.equal(plan.stats.unregisteredDrivers,1);
  assert.equal(plan.changes.find(x=>x.userId===registered).tier,'5y');
  assert.ok(plan.changes.find(x=>x.userId===registered).add.includes('27'));
  assert.equal(plan.changes.find(x=>x.userId===unregistered),undefined,'Unregistered Driver keeps existing tier');
  assert.deepEqual([...plan.changes.find(x=>x.userId===trial).remove],['11','22'],'Trial is excluded and only old cosmetic roles are cleaned');
});

test('Driver Management treats empty official server directory as unknown, never verified zero',async()=>{
  const s=sandbox('driver-management.js',{fetch:async url=>{
    assert.ok(url.includes('/v2/servers'));
    return new Response(JSON.stringify({error:false,response:[]}),{status:200});
  }});
  const result=await s.run('getOnlineObservation(new Set([14351]))');
  assert.equal(result.available,false);
  assert.equal(result.onlineMap,null);
  assert.equal(s.calls.length,1,'Missing server list must never produce a fake map result');
});

test('Driver Management cannot silently skip malformed online server metadata',async()=>{
  const s=sandbox('driver-management.js',{fetch:async url=>{
    assert.ok(url.includes('/v2/servers'));
    return new Response(JSON.stringify({error:false,response:[
      {online:true,name:'Bad server',game:'ETS2',players:24}
    ]}),{status:200});
  }});
  const result=await s.run('getOnlineObservation(new Set([14351]))');
  assert.equal(result.available,false);
  assert.equal(result.onlineMap,null);
  assert.equal(s.calls.length,1);
});

test('Driver Management accepts true zero only for verified empty official servers',async()=>{
  const s=sandbox('driver-management.js',{fetch:async url=>{
    assert.ok(url.includes('/v2/servers'),'No map provider request for verified empty servers');
    return new Response(JSON.stringify({error:false,response:[
      {online:true,name:'Empty ETS2',mapid:1,game:'ETS2',players:0},
      {online:true,name:'Empty ATS',mapid:2,game:'ATS',players:0}
    ]}),{status:200});
  }});
  const result=await s.run('getOnlineObservation(new Set([14351]))');
  assert.equal(result.available,true);
  assert.equal(result.onlineMap.size,0);
  assert.equal(s.calls.length,2);
});

test('Driver Management does not interpret string zero player counts as verified empty',async()=>{
  let directoryReads=0;
  const s=sandbox('driver-management.js',{fetch:async url=>{
    if(url.includes('/v2/servers'))return new Response(JSON.stringify({error:false,response:[
      {online:true,name:'Simulation 1',mapid:1,game:'ETS2',players:++directoryReads===1?'0':1}
    ]}),{status:200});
    assert.ok(url.includes('tracker.ets2map.com'));
    return new Response(JSON.stringify({Success:true,Data:[
      {VtcId:64284,MpId:14351,Name:'Member'}
    ]}),{status:200});
  }});
  const result=await s.run('getOnlineObservation(new Set([14351]))');
  assert.equal(result.available,true);
  assert.equal(result.onlineMap.size,1);
  assert.equal(s.calls.length,4);
});

test('Driver Management skips slow map requests during a recently verified shared map outage',async()=>{
  const health={
    version:1,namespace:'live-systems',service:'truckersmp-map-live',
    status:'down',lastFailureAt:new Date().toISOString()
  };
  const s=sandbox('driver-management.js',{
    files:{'data/api-health/live-systems--truckersmp-map-live.json':JSON.stringify(health)},
    fetch:async()=>{throw Error('No map/network calls permitted during confirmed provider incident');}
  });
  assert.equal(s.run('mapProviderRecentlyUnavailable()'),true);
  const observation=await s.run('getOnlineObservation(new Set([14351]))');
  assert.equal(observation.available,false);
  assert.equal(observation.onlineMap,null);
  assert.equal(s.calls.length,0);
  const current={updatedAt:new Date().toISOString(),drivers:[
    {tmpId:42,username:'Member',current:true,joinDate:new Date().toISOString()}
  ]};
  const summary=s.run('buildSummary('+JSON.stringify(current)+',new Map(),false)');
  assert.equal(summary.currentDrivers,1);
  assert.equal(summary.onlineNow,null);
  assert.equal(summary.onlineObservationStatus,'unavailable');
});

test('Driver Management resumes map checks if shared outage evidence expires or source recovers',async()=>{
  for(const [status,old] of [
    ['down',true],['degraded',true],['healthy',false]
  ]){
    const health={
      namespace:'live-systems',service:'truckersmp-map-live',status,
      lastFailureAt:new Date(Date.now()-(old?40:0)*60*1000).toISOString()
    };
    const s=sandbox('driver-management.js',{
      files:{'data/api-health/live-systems--truckersmp-map-live.json':JSON.stringify(health)},
      fetch:async url=>{
        assert.ok(url.endsWith('/v2/servers'),'Verified-empty official server list requires no map call');
        return new Response(JSON.stringify({error:false,response:[
          {online:true,name:'Empty ETS2',game:'ETS2',mapid:1,players:0}
        ]}),{status:200});
      }
    });
    assert.equal(s.run('mapProviderRecentlyUnavailable()'),false,status);
    const r=await s.run('getOnlineObservation(new Set([14351]))');
    assert.equal(r.available,true,status);
    assert.equal(r.onlineMap.size,0,status);
    assert.equal(s.calls.length,2,status);
  }
});

test('Driver map fast-path rejects invalid or unrelated health states instead of faking an outage',()=>{
  const base={
    namespace:'live-systems',service:'truckersmp-map-live',
    status:'down',lastFailureAt:new Date().toISOString()
  };
  for(const patch of [
    {namespace:'other-system'},
    {service:'unrelated-provider'},
    {lastFailureAt:'invalid'},
    {lastFailureAt:new Date(Date.now()+40*60*1000).toISOString()},
    {status:'healthy'}
  ]){
    const s=sandbox('driver-management.js',{
      files:{'data/api-health/live-systems--truckersmp-map-live.json':JSON.stringify({...base,...patch})}
    });
    assert.equal(s.run('mapProviderRecentlyUnavailable()'),false);
  }
});

test('unreadable existing Driver baseline and history never silently reset',()=>{
  for(const data of ['null','{bad','{}','{"encrypted":true,"ciphertext":"bad"}']){
    const s=sandbox('driver-updates.js',{files:{'data/driver-members.json':data}});
    assert.throws(()=>s.run('loadState()'));
  }
  const s=sandbox('driver-updates.js',{files:{'data/driver-history.json':'{bad'}});
  assert.throws(()=>s.run('loadHistory(74)'),/refusing reinitialization/);
});

test('LOA rejects nonexistent UTC calendar dates instead of rolling into another month',()=>{
  const s=sandbox('driver-loa.js');
  for(const date of ['2026-02-29','2026-04-31','2026-13-01']){
    assert.equal(s.run('dateStart('+JSON.stringify(date)+')'),null);
    assert.equal(s.run('dateEnd('+JSON.stringify(date)+')'),null);
  }
  assert.equal(s.run('dateStart("2028-02-29").toISOString()'),'2028-02-29T00:00:00.000Z');
});
test('existing invalid encrypted LOA and Driver Management states fail closed',async()=>{
  for(const raw of ['null','{bad','{}']){
    const s=sandbox('driver-loa.js',{files:{'data/driver-loa.json':raw}});
    assert.throws(()=>s.run('readLoaState()'));
    const m=sandbox('driver-management.js',{files:{'data/driver-management.json':raw}});
    await assert.rejects(m.run('main()'),/state invalid/);
    assert.equal(m.calls.length,0);
  }
});

test('Driver updates enrich only Management register IDs present in current official VTC',()=>{
  const s=sandbox('driver-updates.js');
  const at='2024-02-02T00:00:00.000Z',id='123456789012345678',other='123456789012345679';
  const expr=`(()=>{const date=new Date('${at}');const register={enabled:true,
    records:new Map([['${id}',date]]),identities:new Map([['${id}',{userId:'${id}',joinedAt:date,platformIds:{truckersmp:'123'}}]])};
    return buildRegisterTmpEnrichment([{tmpId:123,username:'Different Name'},{tmpId:456,username:'ExactNickname'}],
      register,[{user:{id:'${id}',username:'DifferentDiscord'}},{user:{id:'${other}',username:'ExactNickname'}}]);})()`;
  const result=s.run(expr);
  assert.equal(result.size,1);assert.equal(result.get(id).tmpId,123);
  assert.equal(result.get(id).matchSource,'management-private-register');
  assert.equal(result.has(other),false);
});
test('Driver Updates production path no longer uses cached or name-based account matching',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const code=fs.readFileSync(path.join(__dirname,'..','driver-updates.js'),'utf8');
  const body=code.slice(code.indexOf('async function getDiscordAuthoritativeDrivers'),code.indexOf('function compareDiscordDrivers'));
  assert.match(body,/loadRegister\(discordGet/);
  assert.match(body,/buildRegisterTmpEnrichment/);
  assert.doesNotMatch(body,/buildTmpEnrichment\(|loadLoyaltyMappings\(/);
});


test('Driver Management shares Tracker identity checks and cannot claim conflicting membership',async()=>{
  const s=sandbox('driver-management.js',{fetch:async url=>{
    if(url.includes('/v2/servers'))return new Response(JSON.stringify({error:false,response:[{online:true,name:'Simulation',mapid:1,game:'ETS2',players:1}]}),{status:200});
    if(url.includes('tracker.ets2map.com'))return new Response(JSON.stringify({Success:true,Data:[{VtcId:0,MpId:14351,Name:'Member'}]}),{status:200});
    throw Error('Unexpected request');
  }});
  const result=await s.run('getOnlineObservation(new Set([14351]))');
  assert.equal(result.available,false);
  assert.equal(result.onlineMap,null);
  assert.ok(!s.calls.some(c=>c.url.includes('discord.com')||c.url.includes('locations_')));
  assert.equal(s.files.has('output/live-map-coverage.json'),false);
});


test('approved Head of HR and HR Manager may read the private identity register but cannot authorize records',()=>{
  const {assertPrivateChannel,authorizedManager,authorizedRegisterMessage}=require('../driver-loyalty-register');
  const guild='1114967437788577792',owner='999000000000000001',bot='999000000000000002';
  const hr='999000000000000003',head='999000000000000004';
  const roles=[
    {id:guild,name:'@everyone',permissions:'0'},
    {id:'100',name:'HR Manager',permissions:'0'},
    {id:'200',name:'Head of HR',permissions:'0'},
    {id:'300',name:'Kings Management',permissions:'0'}
  ];
  const members=[{user:{id:hr,bot:false},roles:['100']},{user:{id:head,bot:false},roles:['200']}];
  const channel={guild_id:guild,type:0,permission_overwrites:[
    {id:guild,type:0,allow:'0',deny:'1024'},
    {id:'100',type:0,allow:'66560',deny:'0'},
    {id:'200',type:0,allow:String(66560+2**20),deny:'0'},
    {id:'300',type:0,allow:'1024',deny:'0'}
  ]};
  const check=(rs=roles)=>assertPrivateChannel(channel,guild,rs,members,owner,bot);
  assert.doesNotThrow(()=>check());
  for(const id of [hr,head]){
    assert.equal(authorizedManager(id,members,roles,owner),false);
    assert.equal(authorizedRegisterMessage({author:{id,bot:false}},members,roles,owner),false);
  }
  assert.equal(authorizedRegisterMessage({author:{id:owner,bot:false}},members,roles,owner),true);
  assert.throws(()=>check([...roles,{id:'400',name:'HR Manager',permissions:'0'}]),/ambiguous approved reader/);
  channel.permission_overwrites[1].allow='68608';
  assert.throws(()=>check(),/extra: SEND_MESSAGES/);
  channel.permission_overwrites[1].allow='66560';
  assert.throws(()=>check(roles.map(r=>r.id==='100'?{...r,permissions:'2048'}:r)),/inherits channel write/);
  channel.permission_overwrites[1].deny='2048';
  assert.doesNotThrow(()=>check(roles.map(r=>r.id==='100'?{...r,permissions:'2048'}:r)));
  assert.throws(()=>check(roles.map(r=>r.id==='100'?{...r,permissions:'8'}:r)),/Administrator/);
});
