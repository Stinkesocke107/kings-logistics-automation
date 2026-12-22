const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const branding = require('../kings-branding');
const channelSource = require('../kings-discord-channel-source');
const channelId = channelSource.confirmedChannelTarget('system-monitor').id;
const source = fs.readFileSync(path.join(__dirname, '../system-monitor-discord.js'), 'utf8');
const messageId = '1234567890123456789';
const marker = '👑 **Kings Systems — Live Monitor**';

async function run({ content = branding.brandMessageContent(marker + '\nOld status'), author = 'bot', pinned = true, corruptReadback = false, health = {} } = {}) {
  const calls = [];
  const errors = [];
  let stored = { id: messageId, author: { id: author }, content };
  const ctx = {
    require(name) {
      if (name === './kings-discord-channel-source') return channelSource;
      if (name === './kings-branding') return { ...branding, installDiscordBranding() {} };
      if (name === 'fs') return {
        existsSync: () => true,
        readFileSync: () => JSON.stringify({ status: 'UNHEALTHY', checkedAt: '2026-12-02T03:38:00Z', ...health })
      };
      if (name === 'path') return path;
      throw new Error('Unexpected require: ' + name);
    },
    __dirname: '/mock',
    process: { env: { DISCORD_BOT_TOKEN: 'offline-only', SYSTEM_MONITOR_MESSAGE_ID: pinned ? messageId : '' },
      exit(code) { errors.push(code); } },
    console: { log() {}, warn() {}, error(...args) { errors.push(args.join(' ')); } },
    AbortSignal, setTimeout,
    async fetch(url, opts) {
      const endpoint = new URL(url).pathname.replace('/api/v10', '');
      calls.push({ endpoint, method: opts.method });
      let result;
      if (endpoint === '/users/@me') result = { id: 'bot' };
      else if (endpoint.endsWith('/channels')) result = [{ id: channelId, guild_id: channelSource.DEFAULT_GUILD, name: 'system-monitor', type: 0 }];
      else if (endpoint === '/channels/' + channelId + '/messages') result = [stored];
      else if (endpoint === '/channels/' + channelId + '/messages/' + messageId) {
        if (opts.method === 'PATCH') {
          const body = branding.brandDiscordPayload(JSON.parse(opts.body));
          stored = { ...stored, content: body.content };
        } else if (corruptReadback && calls.some(c => c.method === 'PATCH')) {
          return { ok: true, text: async () => JSON.stringify({ ...stored, content: 'wrong readback' }) };
        }
        result = stored;
      } else throw Error('Unexpected endpoint: ' + endpoint);
      return { ok: true, text: async () => JSON.stringify(result) };
    }
  };
  await vm.runInNewContext(source, ctx);
  return { calls, errors, stored };
}

test('pinned branded monitor is patched and independently read back', async () => {
  const r = await run();
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.calls.map(c => c.method), ['GET','GET','GET','PATCH','GET']);
  assert.ok(r.stored.content.startsWith(branding.replaceBrandText(marker)));
  assert.match(r.stored.content, /UNHEALTHY/);
});
test('legacy crown and unpinned branded history both remain recognizable', async () => {
  for (const opts of [{ content: marker + '\nOld status' }, { pinned: false }]) {
    const r = await run(opts);
    assert.deepEqual(r.errors, []);
    assert.equal(r.calls.filter(c => c.method === 'PATCH').length, 1);
  }
});
test('foreign author or wrong heading never receives a write', async () => {
  for (const opts of [{ author: 'other' }, { content: marker + ' fake\nOld status' }]) {
    const r = await run(opts);
    assert.ok(r.errors.includes(1));
    assert.ok(r.calls.every(c => c.method === 'GET'));
  }
});
test('wrong stored readback remains a failed monitor execution', async () => {
  const r = await run({ corruptReadback: true });
  assert.ok(r.errors.includes(1));
  assert.ok(r.errors.some(e => String(e).includes('readback mismatch')));
});
test('independent alerts require successful health and permissions even on monitor failure', () => {
  const yaml = fs.readFileSync(path.join(__dirname, '../.github/workflows/system-monitoring.yml'), 'utf8');
  const step = yaml.split('- name: Process Kings System Alerts')[1].split('- name: Save Monitoring State')[0];
  assert.ok(step.includes("!cancelled() && steps.health.outcome == 'success' && steps.discord_permissions.outcome == 'success'"));
  assert.ok(!step.includes('continue-on-error'));
});

test('monitor discloses the CEO-approved global role-management exception while retaining overall health',async()=>{
  const r=await run({health:{summary:{discordPermissionHealthy:13,discordPermissionChecks:13},discordPermissionAudit:{approvedGlobalPermissions:['MANAGE_ROLES']}}});
  assert.deepEqual(r.errors,[]);
  assert.match(r.stored.content,/MANAGE_ROLES \(CEO-approved\)/);
  assert.match(r.stored.content,/UNHEALTHY/);
});
