const test = require('node:test');
const assert = require('node:assert/strict');

const {
  PERMISSIONS: P,
  basePermissions,
  globalHighRiskPermissions,
  assessGlobalPermissions,
  effectiveChannelPermissions,
  resolveTarget,
  scopedHighRiskFindings,
  parseDiscordRetryMs,
  targetsForGuild
} = require('../discord-permission-audit');

function value(...names) {
  return names.reduce((bits, name) => bits | P[name], 0n);
}
function hasPermission(valueBits, name) {
  const bits = BigInt(valueBits || 0);
  if ((bits & P.ADMINISTRATOR) === P.ADMINISTRATOR) return true;
  return Boolean(P[name] && (bits & P[name]) === P[name]);
}
function role(id, permissions) {
  return { id: String(id), permissions: String(permissions) };
}
function channel(id, name, type = 0, permission_overwrites = []) {
  return { id: String(id).length>=17?String(id):String(100000000000000000n+BigInt(id)), name, type, permission_overwrites };
}
function overwrite(id, type, allow = 0n, deny = 0n) {
  return { id: String(id), type, allow: String(allow), deny: String(deny) };
}

const guildId = '1114967437788577792';
const memberId = '999';
const botRoleId = '200';
const baseRoles = [
  role(guildId, value('VIEW_CHANNEL', 'READ_MESSAGE_HISTORY')),
  role(botRoleId, value('SEND_MESSAGES'))
];
const memberRoles = [botRoleId];
const base = basePermissions(guildId, memberRoles, baseRoles);

test('base permissions OR everyone and assigned bot roles', () => {
  assert.equal(hasPermission(base, 'VIEW_CHANNEL'), true);
  assert.equal(hasPermission(base, 'READ_MESSAGE_HISTORY'), true);
  assert.equal(hasPermission(base, 'SEND_MESSAGES'), true);
  assert.equal(hasPermission(base, 'MANAGE_THREADS'), false);
});

test('@everyone deny removes a base permission', () => {
  const c = channel('1', 'driver-leadership', 0, [
    overwrite(guildId, 0, 0n, P.SEND_MESSAGES)
  ]);
  const effective = effectiveChannelPermissions(c, guildId, memberId, memberRoles, base);
  assert.equal(hasPermission(effective, 'SEND_MESSAGES'), false);
});

test('assigned role overwrite can restore a permission after everyone deny', () => {
  const c = channel('2', 'staff-leadership', 0, [
    overwrite(guildId, 0, 0n, P.SEND_MESSAGES),
    overwrite(botRoleId, 0, P.SEND_MESSAGES, 0n)
  ]);
  const effective = effectiveChannelPermissions(c, guildId, memberId, memberRoles, base);
  assert.equal(hasPermission(effective, 'SEND_MESSAGES'), true);
});

test('member-specific overwrite is applied after role overwrites', () => {
  const c = channel('3', 'hr-leadership', 0, [
    overwrite(botRoleId, 0, P.SEND_MESSAGES, 0n),
    overwrite(memberId, 1, 0n, P.SEND_MESSAGES)
  ]);
  const effective = effectiveChannelPermissions(c, guildId, memberId, memberRoles, base);
  assert.equal(hasPermission(effective, 'SEND_MESSAGES'), false);
});

test('administrator bypass satisfies channel requirements', () => {
  const adminBase = value('ADMINISTRATOR');
  const c = channel('4', 'private', 0, [
    overwrite(guildId, 0, 0n, value('VIEW_CHANNEL', 'SEND_MESSAGES'))
  ]);
  const effective = effectiveChannelPermissions(c, guildId, memberId, memberRoles, adminBase);
  for (const permission of ['VIEW_CHANNEL', 'SEND_MESSAGES', 'MANAGE_THREADS']) {
    assert.equal(hasPermission(effective, permission), true);
  }
});

test('unconfirmed duplicate names remain ambiguous even when only one allows access', () => {
  const target = {
    key: 'hr-leadership',
    name: 'hr-leadership',
    types: [0],
    required: ['VIEW_CHANNEL', 'SEND_MESSAGES', 'READ_MESSAGE_HISTORY']
  };
  const channels = [
    channel('10', '👥┃hr-leadership', 0, [overwrite(memberId, 1, 0n, P.VIEW_CHANNEL)]),
    channel('11', 'hr-leadership')
  ];
  const result = resolveTarget(target, channels, { guildId, memberId, memberRoleIds: memberRoles, base });
  assert.equal(result.status, 'ambiguous');
  assert.equal(result.selected, null);
  assert.equal(result.candidates.filter(x=>x.satisfies).length,1);
});

test('multiple fully usable duplicate targets fail closed as ambiguous', () => {
  const target = {
    key: 'system-alerts',
    name: 'system-alerts',
    types: [0],
    required: ['VIEW_CHANNEL', 'SEND_MESSAGES', 'READ_MESSAGE_HISTORY']
  };
  const result = resolveTarget(
    target,
    [channel('20', 'system-alerts'), channel('21', '🚨 system-alerts')],
    { guildId, memberId, memberRoleIds: memberRoles, base }
  );
  assert.equal(result.status, 'ambiguous');
  assert.equal(result.candidates.filter((item) => item.satisfies).length, 2);
});

test('scoped high-risk permissions are accepted only on the intended target', () => {
  const elevatedBaseRoles = [
    role(guildId, value('VIEW_CHANNEL', 'READ_MESSAGE_HISTORY')),
    role(botRoleId, value('SEND_MESSAGES'))
  ];
  const elevatedBase = basePermissions(guildId, memberRoles, elevatedBaseRoles);
  const source = channel('30', 'kings-convoys', 15, [overwrite(botRoleId, 0, P.MANAGE_THREADS, 0n)]);
  const other = channel('31', 'general', 0, [overwrite(botRoleId, 0, P.MANAGE_THREADS, 0n)]);
  const targetById = new Map([
    [source.id, { key: 'source', allowedRisk: ['MANAGE_THREADS'] }]
  ]);
  const findings = scopedHighRiskFindings(
    [source, other],
    targetById,
    {
      guildId,
      memberId,
      memberRoleIds: memberRoles,
      base: elevatedBase,
      roleNames: new Map([[botRoleId, 'Kings Systems Bot']])
    }
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0].channelId, other.id);
  assert.deepEqual(findings[0].permissions, ['MANAGE_THREADS']);
});

test('Discord retry timing honors retry_after and caps excessive delays', () => {
  const response = { headers: { get: () => null } };
  assert.equal(parseDiscordRetryMs(response, JSON.stringify({ retry_after: 9.999 }), 0), 9999);
  assert.equal(parseDiscordRetryMs(response, JSON.stringify({ retry_after: 60 }), 0), 30000);
});

test('all permission audit targets use confirmed IDs shared with the inventory',()=>{
  const {TARGETS}=require('../kings-discord-channel-source');
  const {targets}=targetsForGuild([]);
  assert.equal(targets.length,11);
  for(const t of targets){
    assert.ok(TARGETS.some(ref=>ref.id===t.id&&JSON.stringify(ref.types)===JSON.stringify(t.types)));
  }
  assert.equal(new Set(targets.map(t=>t.id)).size,targets.length);
});
test('confirmed target is immune to name changes and refuses accessible replacement lookalikes',()=>{
  const target=targetsForGuild([]).targets.find(t=>t.key==='driver-leadership');
  const actual=channel(target.id,'new channel name');
  const lookalike=channel('50','driver-leadership');
  const context={guildId,memberId,memberRoleIds:memberRoles,base};
  const verified=resolveTarget(target,[actual,lookalike],context);
  assert.equal(verified.status,'resolved');
  assert.equal(verified.selected.channel.id,target.id);
  assert.equal(verified.reason,'channel-name-differs-id-verified');
  assert.equal(resolveTarget(target,[lookalike],context).status,'missing');
  const noAccess=channel(target.id,'new channel name',0,[overwrite(memberId,1,0n,P.VIEW_CHANNEL)]);
  assert.equal(resolveTarget(target,[noAccess,lookalike],context).status,'insufficient');
  assert.equal(resolveTarget(target,[{...actual,guild_id:'999999999999999999'},lookalike],context).reason,'guild-mismatch');
  assert.equal(resolveTarget(target,[actual,{...actual}],context).status,'ambiguous');
  assert.equal(resolveTarget(target,[{...actual,type:15},lookalike],context).status,'missing');
});

test('guild-wide critical permissions are never omitted from the base risk audit', () => {
  for (const permission of ['ADMINISTRATOR','KICK_MEMBERS','BAN_MEMBERS','MANAGE_ROLES','MODERATE_MEMBERS']) {
    assert.deepEqual(globalHighRiskPermissions(value(permission, 'VIEW_CHANNEL')), [permission]);
  }
});
test('guild-wide warnings and critical rights are reported separately from ordinary access', () => {
  assert.deepEqual(globalHighRiskPermissions(base), []);
  const elevated = basePermissions(guildId, memberRoles, [
    role(guildId, value('VIEW_CHANNEL','MANAGE_GUILD')),
    role(botRoleId, value('SEND_MESSAGES','MANAGE_ROLES'))
  ]);
  assert.deepEqual(new Set(globalHighRiskPermissions(elevated)), new Set(['MANAGE_GUILD','MANAGE_ROLES']));
});

// The bot ID was verified from its authenticated production audit member overwrites.
const approvedBotId='1404524559214051499';
function approvalFixture(permissions=['MANAGE_ROLES']){
  const roleId='1444444444444444444';
  const roles=[role(guildId,value('VIEW_CHANNEL')),role(roleId,value(...permissions))];
  const me={id:approvedBotId,bot:true};
  return {base:basePermissions(guildId,[roleId],roles),context:{guildId,guild:{id:guildId},me,botMember:{user:{...me},roles:[roleId]},roles}};
}
test('CEO exception retains observed MANAGE_ROLES only for the verified Kings Systems Bot on the Kings guild',()=>{
  const {base,context}=approvalFixture();
  const a=assessGlobalPermissions(base,context);
  assert.deepEqual(a.permissions,['MANAGE_ROLES']);
  assert.deepEqual(a.approved.map(x=>x.permission),['MANAGE_ROLES']);
  assert.deepEqual(a.unapproved,[]);
});
test('permission exception never suppresses administrator or moderation rights',()=>{
  const {base,context}=approvalFixture(['MANAGE_ROLES','ADMINISTRATOR','KICK_MEMBERS','BAN_MEMBERS','MODERATE_MEMBERS','MANAGE_GUILD']);
  const a=assessGlobalPermissions(base,context);
  assert.deepEqual(a.approved.map(x=>x.permission),['MANAGE_ROLES']);
  assert.deepEqual(new Set(a.unapproved),new Set(['ADMINISTRATOR','KICK_MEMBERS','BAN_MEMBERS','MODERATE_MEMBERS','MANAGE_GUILD']));
});
test('permission exception fails closed for wrong guild, another bot, human identity, incomplete role evidence and everyone grants',()=>{
  const {base,context}=approvalFixture();
  for (const variant of [
    {...context,guildId:'1999999999999999999'},
    {...context,guild:{id:'1999999999999999999'}},
    {...context,me:{id:'1999999999999999999',bot:true}},
    {...context,me:{id:approvedBotId,bot:false}},
    {...context,botMember:{...context.botMember,user:{id:'1999999999999999999',bot:true}}},
    {...context,botMember:{...context.botMember,user:{id:approvedBotId,bot:false}}},
    {...context,roles:[...context.roles,context.roles[1]]},
    {...context,roles:[context.roles[0]]},
    {...context,roles:[role(guildId,value('VIEW_CHANNEL','MANAGE_ROLES')),context.roles[1]]}
  ]){
    const observed=basePermissions(guildId,variant.botMember.roles,variant.roles);
    assert.deepEqual(assessGlobalPermissions(observed|P.MANAGE_ROLES,variant).approved,[]);
    assert.deepEqual(assessGlobalPermissions(observed|P.MANAGE_ROLES,variant).unapproved,['MANAGE_ROLES']);
  }
});
test('absence of MANAGE_ROLES does not create an exception record',()=>{
  const {base,context}=approvalFixture(['VIEW_CHANNEL']);
  const a=assessGlobalPermissions(base,context);
  assert.deepEqual(a.permissions,[]);
  assert.deepEqual(a.approved,[]);
});
