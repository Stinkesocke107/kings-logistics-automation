'use strict';

const path = require('path');

const target = process.argv[2];
if (!target) {
  console.error('Usage: node convoy-e2e-dry-run.js <script.js>');
  process.exit(2);
}

const allowedTargets = new Set([
  'kings-convoy-announcements.js',
  'convoy-driver-reminders.js',
  'kings-convoy-announcement-verifier.js'
]);

if (!allowedTargets.has(target)) {
  console.error(`Dry-run target is not allowlisted: ${target}`);
  process.exit(2);
}

const originalFetch = global.fetch;
if (typeof originalFetch !== 'function') {
  console.error('Global fetch is unavailable. Node.js 18+ is required.');
  process.exit(2);
}

let blockedDiscordWrites = 0;

function requestUrl(input) {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input?.url || String(input);
}

function requestMethod(input, init) {
  return String(init?.method || input?.method || 'GET').toUpperCase();
}

global.fetch = async function convoyDryRunFetch(input, init = {}) {
  const url = requestUrl(input);
  const method = requestMethod(input, init);
  const isDiscord = /^https:\/\/discord\.com\/api\/v\d+\//i.test(url);

  if (!isDiscord || method === 'GET') {
    return originalFetch(input, init);
  }

  // The announcement script must simulate no delivery at all. Never return
  // a fake message ID which could be treated as an independent readback.
  blockedDiscordWrites += 1;
  console.error('[CONVOY DRY-RUN] Unexpected Discord mutation blocked.');
  throw Error('CONVOY_DRY_RUN_MUTATION_BLOCKED');

};

process.env.CONVOY_DRY_RUN = 'true';

process.on('beforeExit', () => {
  console.log(`Convoy E2E dry-run summary: blocked unexpected Discord writes=${blockedDiscordWrites}. Candidates are validated by the dry-run producer; no delivery claimed.`);
  console.log('No Discord mutation was sent by the dry-run wrapper.');
  if (blockedDiscordWrites > 0) process.exitCode = 1;
});

require(path.resolve(process.cwd(), target));

