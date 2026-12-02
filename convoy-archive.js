require('./kings-branding').installDiscordBranding();
const fs = require('fs');

const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const FORUM_ID = process.env.DISCORD_CONVOY_FORUM_ID || '1550619824005062697';
const REPORT_PATH = 'output/convoy-check-results.json';
const ARCHIVE_DELAY_HOURS = Number(process.env.CONVOY_ARCHIVE_DELAY_HOURS || 72);

if (!TOKEN) {
  console.error('Missing DISCORD_BOT_TOKEN.');
  process.exit(1);
}

if (!fs.existsSync(REPORT_PATH)) {
  console.error(`Missing ${REPORT_PATH}. Run convoy-checker.js first.`);
  process.exit(1);
}

if (!Number.isFinite(ARCHIVE_DELAY_HOURS) || ARCHIVE_DELAY_HOURS < 1) {
  console.error('CONVOY_ARCHIVE_DELAY_HOURS must be a number of at least 1.');
  process.exit(1);
}

const API = 'https://discord.com/api/v10';
const ARCHIVE_DELAY_SECONDS = ARCHIVE_DELAY_HOURS * 60 * 60;

async function discord(path, options = {}) {
  const method = options.method || 'GET';
  const headers = {
    Authorization: `Bot ${TOKEN}`,
    'User-Agent': 'Kings Logistics Convoy Archive/1.0'
  };

  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Discord API ${response.status} on ${method} ${path}: ${text.slice(0, 500)}`);
  }

  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isTestThread(item) {
  if (typeof item.testThread === 'boolean') return item.testThread;
  return /^\s*\[?test\]?(?:\s|[-_:])/i.test(item.name || '');
}

function unixFromIso(value) {
  if (!value) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 1000);
}

function archiveBaseUnix(item) {
  if (!item.eventTimeValid || !Number.isFinite(Number(item.eventUnix))) return null;

  const eventUnix = Number(item.eventUnix);

  if (item.status === 'Cancelled') {
    const cancelledUnix = unixFromIso(item.staffStatus?.timestamp);
    if (cancelledUnix) return cancelledUnix;
  }

  return eventUnix;
}

async function main() {
  const report = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8'));

  if (report.guildId !== GUILD_ID || report.forumId !== FORUM_ID || !Array.isArray(report.threads)) {
    throw new Error('Convoy archive source identity unverified');
  }
  const generated = Date.parse(report.generatedAt);
  const finalized = Date.parse(report.finalization?.finalizedAt || report.generatedAt);
  if (!Number.isFinite(generated) || !Number.isFinite(finalized) || generated > finalized || finalized > Date.now()+60000 || Date.now()-generated>30*60000) {
    throw new Error('Convoy archive source stale or invalid');
  }

  const nowUnix = Math.floor(Date.now() / 1000);
  let archivedCount = 0;
  let failed = 0;

  console.log(`Kings Convoy Archive started. Delay: ${ARCHIVE_DELAY_HOURS} hours.`);

  for (const item of report.threads || []) {
    if (item.ignored || item.error) continue;
    if (isTestThread(item)) continue;
    if (!['Completed', 'Cancelled'].includes(item.status)) continue;
    if (item.archived || item.locked) continue;

    const baseUnix = archiveBaseUnix(item);
    if (!baseUnix) {
      console.log(`- ${item.name} | skipped: valid event time required`);
      continue;
    }

    const archiveAt = baseUnix + ARCHIVE_DELAY_SECONDS;
    if (nowUnix < archiveAt) {
      console.log(`- ${item.name} | not due yet`);
      continue;
    }

    try {
      const thread = await discord(`/channels/${item.threadId}`);

      if (thread.id !== item.threadId || thread.guild_id !== GUILD_ID || thread.parent_id !== FORUM_ID) {
        failed += 1;
        console.warn('Convoy archive: source identity mismatch');
        continue;
      }

      if (thread.thread_metadata?.archived) {
        console.log(`- ${item.name} | already archived`);
        continue;
      }

      if (thread.thread_metadata?.locked) {
        console.log(`- ${item.name} | skipped: thread is locked`);
        continue;
      }

      // Refuse to archive when the current forum status no longer matches
      // the finalized checker result (for example after a Staff correction).
      const target = report.forum?.statusTagsAvailable?.[item.status]?.id;
      const statusIds = Object.values(report.forum?.statusTagsAvailable || {}).map(x=>x.id);
      if (!target || !Array.isArray(thread.applied_tags) || !thread.applied_tags.includes(target) ||
          thread.applied_tags.filter(id=>statusIds.includes(id)).length!==1) {
        failed += 1;
        console.warn('Convoy archive: current final status not verified');
        continue;
      }
      await discord(`/channels/${item.threadId}`, {
        method: 'PATCH',
        body: { archived: true }
      });
      const stored = await discord(`/channels/${item.threadId}`);
      if (stored?.id !== item.threadId || stored.guild_id !== GUILD_ID || stored.parent_id !== FORUM_ID || stored.thread_metadata?.archived !== true) {
        throw new Error('Convoy archive stored readback unverified');
      }
      archivedCount += 1;
      console.log(`- ${item.name} | archived automatically`);
    } catch (error) {
      failed += 1;
      console.warn('Convoy archive: write or independent readback failed');
    }
  }

  console.log(`Kings Convoy Archive finished. Archived this run: ${archivedCount}.`);
  if (failed > 0) process.exitCode = 1;

}

main().catch((error) => {
  console.error('Kings Convoy Archive failed:', error.message);
  process.exit(1);
});
