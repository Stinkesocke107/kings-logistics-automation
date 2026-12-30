'use strict';

const fs = require('fs');
const path = require('path');
const { resilientFetchJson } = require('./api-resilience');
const { brandDiscordPayload } = require('./kings-branding');

const ROOT = __dirname;
const VTC_ID = 64284;
const BASELINE_ARTICLE_ID = 70783;
const PUBLICATION_FILE = path.join(ROOT, 'data', 'news-publication-state.json');
const DEDUPE_FILE = path.join(ROOT, 'data', 'last-news.json');
const LIVE_PROOF_FILE = path.join(ROOT, 'data', 'news-live-proof.json');
const OUTPUT_FILE = path.join(ROOT, 'output', 'news-production-verification.json');
const DISCORD_API = 'https://discord.com/api/v10';
const SNOWFLAKE = /^\d{17,22}$/;

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function webhookIdFromUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if(url.protocol!=='https:'||!['discord.com','discordapp.com'].includes(url.hostname)||
       url.port||url.username||url.password)return null;
    return url.pathname.match(/^\/api(?:\/v(?:9|10))?\/webhooks\/(\d{17,22})\/[A-Za-z0-9._-]+\/?$/)?.[1]||null;
  } catch {
    return null;
  }
}

function validatePublication(value) {
  if (!value || typeof value !== 'object' || value.version !== 1) return 'missing-or-invalid-publication-evidence';
  if (!Number.isSafeInteger(Number(value.articleId)) || Number(value.articleId) <= 0) return 'invalid-article-id';
  if (!SNOWFLAKE.test(String(value.discordMessageId || ''))) return 'invalid-discord-message-id';
  if (!SNOWFLAKE.test(String(value.discordChannelId || ''))) return 'invalid-discord-channel-id';
  if (value.url!==`https://truckersmp.com/vtc/${VTC_ID}/news/${Number(value.articleId)}`) return 'invalid-article-url';
  if (!value.title || typeof value.title !== 'string') return 'invalid-article-title';
  if (typeof value.postedAt!=='string'||!Number.isFinite(Date.parse(value.postedAt))) return 'invalid-posted-at';
  if (value.articlePublishedAt!==null&&(typeof value.articlePublishedAt!=='string'||!Number.isFinite(Date.parse(value.articlePublishedAt)))) return 'invalid-article-published-at';
  return null;
}

async function discordGet(endpoint, token) {
  return resilientFetchJson(`${DISCORD_API}${endpoint}`, {
    label: 'discord-news-proof',
    retries: 3,
    timeoutMs: 15000,
    fetchOptions: {
      headers: {
        Authorization: `Bot ${token}`,
        Accept: 'application/json',
        'User-Agent': 'Kings Logistics News Production Verifier'
      }
    },
    validateJson: (payload) => payload !== null && payload !== undefined
  });
}

function messageMatchesArticle(message, evidence) {
  return Array.isArray(message?.embeds) && message.embeds.some((embed) => String(embed?.url || '') === String(evidence.url));
}

function proofAlreadyAccepted(value) {
  return Boolean(
    value &&
    !validatePublication(value) &&
    value.status === 'VERIFIED-LIVE-NEWS' &&
    Number(value.articleId) > BASELINE_ARTICLE_ID &&
    SNOWFLAKE.test(String(value.discordWebhookId || '')) &&
    Number(value.duplicateMatches) === 1 &&
    Number.isFinite(Date.parse(value.verifiedAt||'')) &&
    Date.parse(value.verifiedAt)>=Date.parse(value.postedAt) &&
    Date.parse(value.verifiedAt)<=Date.now()+300000
  );
}
function proofMatchesPublication(proof,evidence,webhookId){
  return proofAlreadyAccepted(proof)&&String(proof.discordWebhookId)===webhookId&&
    Number(proof.articleId)===Number(evidence.articleId)&&
    ['title','url','discordMessageId','discordChannelId','postedAt','articlePublishedAt'].every(key=>proof[key]===evidence[key]);
}
function dedupeMatchesPublication(dedupe,evidence){
  return Boolean(dedupe&&Number(dedupe.lastId)===Number(evidence.articleId)&&
    dedupe.lastTitle===evidence.title&&dedupe.lastUrl===evidence.url);
}
function expectedNewsTitle(title){
  return brandDiscordPayload({embeds:[{title:title.length<=256?title:title.slice(0,253)+'...'}]}).embeds[0].title;
}
function deliveryIssues(message,evidence,webhookId){
  const issues=[];
  if(String(message?.id||'')!==String(evidence.discordMessageId))issues.push('Discord message ID mismatch.');
  if(String(message?.channel_id||'')!==String(evidence.discordChannelId))issues.push('Discord channel ID mismatch.');
  if(String(message?.webhook_id||'')!==webhookId)issues.push('Discord message was not created by the configured News webhook.');
  const matching=Array.isArray(message?.embeds)?message.embeds.filter(e=>e?.url===evidence.url):[];
  if(matching.length!==1||matching[0].title!==expectedNewsTitle(evidence.title))issues.push('Discord news article or title mismatch.');
  if(Date.parse(message?.timestamp||'')!==Date.parse(evidence.postedAt))issues.push('Discord publication timestamp mismatch.');
  if(message?.mention_everyone!==false||!Array.isArray(message.mentions)||message.mentions.length||
     !Array.isArray(message.mention_roles)||message.mention_roles.length)issues.push('Discord News mention boundaries unverified.');
  return issues;
}
async function findOfficialMatches(evidence,webhookId,token){
  const matches=[];
  let before='';
  // Match the publisher's bounded full-history safety contract, never count
  // a truncated first page as proof of unique delivery.
  for(let n=0;n<60;n++){
    const page=await discordGet(`/channels/${evidence.discordChannelId}/messages?limit=100${before?'&before='+before:''}`,token);
    if(!Array.isArray(page)||page.length>100)throw Error('Discord News history unverified.');
    for(const item of page){
      const id=String(item?.id||'');
      if(!SNOWFLAKE.test(id)||String(item?.channel_id||'')!==String(evidence.discordChannelId)||
         (before&&BigInt(id)>=BigInt(before)))throw Error('Discord News history cursor or channel invalid.');
      before=id;
      if(String(item?.webhook_id||'')===webhookId&&messageMatchesArticle(item,evidence))matches.push(id);
    }
    if(page.length<100)return matches;
  }
  throw Error('Discord News history exceeds verified read window.');
}

async function main() {
  const existingProof = readJson(LIVE_PROOF_FILE);
  const evidence = readJson(PUBLICATION_FILE);
  const publicationError = validatePublication(evidence);
  if (!evidence || publicationError || Number(evidence.articleId) <= BASELINE_ARTICLE_ID) {
    // Missing first genuine publication may be pending. Invalid evidence, or
    // disappearance/regression after an accepted proof, is not a pending first run.
    const failed=Boolean(existingProof)||(evidence!==null&&Boolean(publicationError));
    const report = {
      version: 1,
      point: 23,
      checkedAt: new Date().toISOString(),
      status: failed?'NEWS-LIVE-PROOF-FAILED':'PENDING-LIVE-NEWS',
      baselineArticleId: BASELINE_ARTICLE_ID,
      currentPublicationArticleId: Number(evidence?.articleId || 0) || null,
      reason: publicationError || 'waiting-for-genuine-new-article-after-baseline',
      issues: failed?[publicationError||'current-publication-behind-accepted-proof']:[]
    };
    writeJson(OUTPUT_FILE, report);
    console.log(`News live proof ${report.status}: ${report.reason}.`);
    if(failed)process.exitCode=1;
    return;
  }

  const botToken = String(process.env.DISCORD_BOT_TOKEN || '');
  const webhookUrl = String(process.env.NEWS_DISCORD_WEBHOOK_URL || '');
  if (!botToken) throw new Error('DISCORD_BOT_TOKEN is required for News production verification.');
  const expectedWebhookId = webhookIdFromUrl(webhookUrl);
  if (!expectedWebhookId) throw new Error('NEWS_DISCORD_WEBHOOK_URL does not expose a valid Discord webhook ID.');

  const issues = [];
  const dedupe = readJson(DEDUPE_FILE);
  if (!dedupeMatchesPublication(dedupe,evidence)) issues.push('News dedupe state does not match the current publication.');
  if (proofAlreadyAccepted(existingProof)&&Number(existingProof.articleId)>Number(evidence.articleId))
    issues.push('Current publication regressed behind accepted proof.');

  const reusedAcceptedProof=proofMatchesPublication(existingProof,evidence,expectedWebhookId);
  const message = await discordGet(`/channels/${evidence.discordChannelId}/messages/${evidence.discordMessageId}`, botToken);
  issues.push(...deliveryIssues(message,evidence,expectedWebhookId));
  // The exact current article's already accepted source/uniqueness proof can
  // be reused, but the original Discord message is always independently read
  // again. No older article can stand in for a new publication.
  let duplicateMatches=reusedAcceptedProof?Number(existingProof.duplicateMatches):null;
  let uniquenessRechecked=false;
  if(!reusedAcceptedProof&&!issues.length){
    const articleData = await resilientFetchJson(`https://api.truckersmp.com/v2/vtc/${VTC_ID}/news`, {
      label: 'truckersmp-news-proof',
      retries: 3,
      timeoutMs: 15000,
      fetchOptions: { headers: { Accept: 'application/json', 'User-Agent': 'Kings Logistics News Production Verifier' } },
      validateJson: (payload) => Boolean(payload && payload.error !== true && Array.isArray(payload.response?.news))
    });
    const articles = articleData.response.news.filter((item) => Number(item.id) === Number(evidence.articleId));
    if (articles.length!==1) issues.push('TruckersMP article identity is missing or ambiguous.');
    if (articles.length===1 && String(articles[0].title || '').trim() !== String(evidence.title).trim()) issues.push('Publication evidence title does not match TruckersMP.');
    if (articles.length===1 && evidence.articlePublishedAt!==null &&
       Date.parse(articles[0].published_at)!==Date.parse(evidence.articlePublishedAt))issues.push('Publication evidence date does not match TruckersMP.');

    const matches=await findOfficialMatches(evidence,expectedWebhookId,botToken);
    duplicateMatches=matches.length;
    uniquenessRechecked=true;
    if(duplicateMatches!==1||matches[0]!==String(evidence.discordMessageId))issues.push('Expected exactly one configured News webhook delivery matching the stored message.');
  }

  const healthy = issues.length === 0;
  const proof = healthy ? (reusedAcceptedProof?existingProof:{
    version: 1,
    status: 'VERIFIED-LIVE-NEWS',
    articleId: Number(evidence.articleId),
    title: evidence.title,
    url: evidence.url,
    articlePublishedAt: evidence.articlePublishedAt || null,
    postedAt: evidence.postedAt,
    discordMessageId: String(evidence.discordMessageId),
    discordChannelId: String(evidence.discordChannelId),
    discordWebhookId: expectedWebhookId,
    duplicateMatches,
    verifiedAt: new Date().toISOString()
  }) : null;

  const report = {
    version: 1,
    point: 23,
    checkedAt: new Date().toISOString(),
    status: healthy ? 'VERIFIED-LIVE-NEWS' : 'NEWS-LIVE-PROOF-FAILED',
    baselineArticleId: BASELINE_ARTICLE_ID,
    evidence,
    duplicateMatches,
    reusedAcceptedProof,
    currentMessageRechecked:true,
    uniquenessRechecked,
    proof,
    issues
  };
  writeJson(OUTPUT_FILE, report);
  if (proof&&!reusedAcceptedProof) writeJson(LIVE_PROOF_FILE, proof);

  console.log(`News production verification: ${report.status}`);
  console.log(`Article: ${evidence.articleId}; current Discord message checked; uniqueness evidence ${reusedAcceptedProof?'retained':'rechecked'}: ${duplicateMatches}.`);
  if (issues.length) {
    for (const issue of issues) console.error(`- ${issue}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`News production verifier failed: ${error.stack || error.message}`);
  process.exitCode = 1;
});

module.exports = { webhookIdFromUrl, validatePublication, messageMatchesArticle, proofAlreadyAccepted };
