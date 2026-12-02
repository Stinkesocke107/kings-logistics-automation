const {installDiscordBranding,brandDiscordPayload}=require('./kings-branding');
installDiscordBranding();
const { resilientFetchJson } = require('./api-resilience');
const fs = require('fs');
const path = require('path');

const KINGS_VTC_ID = 64284;
const NEWS_API_URL = `https://api.truckersmp.com/v2/vtc/${KINGS_VTC_ID}/news`;
const DISCORD_WEBHOOK_URL = process.env.NEWS_DISCORD_WEBHOOK_URL;
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || '';
const DISCORD_API = 'https://discord.com/api/v10';
const SNOWFLAKE = /^\d{17,22}$/;
const STATE_FILE = path.join(__dirname, 'data', 'last-news.json');
const PUBLICATION_STATE_FILE = path.join(__dirname, 'data', 'news-publication-state.json');
const KINGS_COLOR = parseInt('182dff', 16);

function cleanText(text = '') {
  return String(text)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function truncate(text, maxLength) {
  if (!text) return '';
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 3)}...`;
}

function webhookWaitUrl(value) {
  const url = new URL(String(value || ''));
  url.searchParams.set('wait', 'true');
  return url.toString();
}

async function getNews() {
  console.log('Loading Kings Logistics TruckersMP News API with resilience...');
  const data = await resilientFetchJson(NEWS_API_URL, {
    label: 'truckersmp-vtc-news',
    retries: 3,
    timeoutMs: 15000,
    fetchOptions: {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Kings Logistics GitHub Automation'
      }
    },
    validateJson: (payload) => Boolean(
      payload && payload.error !== true && payload.response && Array.isArray(payload.response.news)
    )
  });

  const news = data.response.news
    .map(item => ({
      id: Number(item.id),
      title: String(item.title || 'Kings Logistics News').trim() || 'Kings Logistics News',
      description: cleanText(item.content_summary || ''),
      author: String(item.author || 'Kings Logistics').trim() || 'Kings Logistics',
      publishedAt: item.published_at || null,
      updatedAt: item.updated_at || null,
      url: `https://truckersmp.com/vtc/${KINGS_VTC_ID}/news/${item.id}`
    }))
    .filter(item => Number.isFinite(item.id) && item.id > 0);

  news.sort((a, b) => new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime());
  if (news.length === 0) throw new Error('No Kings Logistics news posts were returned by TruckersMP.');
  console.log(`Loaded ${news.length} Kings Logistics news post(s).`);
  console.log(`Latest news: ${news[0].title}`);
  return news;
}

function validateState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Invalid last-news.json schema; refusing to reset it.');
  const lastId = Number(state.lastId);
  if (!Number.isInteger(lastId) || lastId <= 0) throw new Error('Invalid last-news.json lastId; refusing to reset it.');
  if (typeof state.lastTitle !== 'string' || !state.lastTitle.trim()) throw new Error('Invalid last-news.json lastTitle; refusing to reset it.');
  if (typeof state.lastUrl !== 'string' || !/^https:\/\/truckersmp\.com\/vtc\/64284\/news\/\d+$/.test(state.lastUrl)) throw new Error('Invalid last-news.json lastUrl; refusing to reset it.');
  if (typeof state.updatedAt !== 'string' || Number.isNaN(new Date(state.updatedAt).getTime())) throw new Error('Invalid last-news.json updatedAt; refusing to reset it.');
  return { lastId, lastTitle: state.lastTitle, lastUrl: state.lastUrl, updatedAt: state.updatedAt };
}

function loadState() {
  if (!fs.existsSync(STATE_FILE)) return null;
  let state;
  try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch (error) { throw new Error(`Invalid state last-news.json; refusing to reset it: ${error.message}`); }
  return validateState(state);
}

function saveState(newsItem) {
  if (!newsItem || !Number.isInteger(Number(newsItem.id)) || Number(newsItem.id) <= 0) throw new Error('Refusing to save invalid News state.');
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const state = {
    lastId: Number(newsItem.id),
    lastTitle: String(newsItem.title || 'Kings Logistics News'),
    lastUrl: String(newsItem.url || `https://truckersmp.com/vtc/${KINGS_VTC_ID}/news/${newsItem.id}`),
    updatedAt: new Date().toISOString()
  };
  validateState(state);
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  console.log(`News state checkpoint updated to article ${state.lastId}.`);
  return state;
}

function validatePublicationState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Invalid News publication evidence.');
  if (state.version !== 1) throw new Error('Invalid News publication evidence version.');
  if (!Number.isInteger(Number(state.articleId)) || Number(state.articleId) <= 0) throw new Error('Invalid News publication articleId.');
  if (typeof state.title !== 'string' || !state.title.trim()) throw new Error('Invalid News publication title.');
  if (typeof state.url !== 'string' || !/^https:\/\/truckersmp\.com\/vtc\/64284\/news\/\d+$/.test(state.url)) throw new Error('Invalid News publication URL.');
  if (!/^\d+$/.test(String(state.discordMessageId || ''))) throw new Error('Invalid News publication Discord message ID.');
  if (!/^\d+$/.test(String(state.discordChannelId || ''))) throw new Error('Invalid News publication Discord channel ID.');
  if (typeof state.postedAt !== 'string' || Number.isNaN(Date.parse(state.postedAt))) throw new Error('Invalid News publication postedAt.');
  if (state.articlePublishedAt !== null && (typeof state.articlePublishedAt !== 'string' || Number.isNaN(Date.parse(state.articlePublishedAt)))) throw new Error('Invalid News publication articlePublishedAt.');
  return state;
}

function savePublicationEvidence(newsItem, discordMessage) {
  const evidence = {
    version: 1,
    articleId: Number(newsItem.id),
    title: String(newsItem.title || 'Kings Logistics News'),
    url: String(newsItem.url),
    articlePublishedAt: newsItem.publishedAt ? new Date(newsItem.publishedAt).toISOString() : null,
    discordMessageId: String(discordMessage?.id || ''),
    discordChannelId: String(discordMessage?.channel_id || ''),
    postedAt: new Date(discordMessage.timestamp).toISOString()
  };
  validatePublicationState(evidence);
  fs.mkdirSync(path.dirname(PUBLICATION_STATE_FILE), { recursive: true });
  fs.writeFileSync(PUBLICATION_STATE_FILE, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  console.log(`News publication evidence stored for Discord message ${evidence.discordMessageId}.`);
  return evidence;
}

async function newsDiscordGet(url, bot=false) {
  let response;
  try {
    response=await fetch(url,{method:'GET',headers:{Accept:'application/json',...(bot?{Authorization:'Bot '+DISCORD_BOT_TOKEN}:{})}});
  } catch {throw Error('News Discord readback unavailable');}
  if(!response?.ok)throw Error('News Discord readback unavailable');
  try{return await response.json();}catch{throw Error('News Discord readback invalid');}
}
async function resolveNewsTarget() {
  if(!DISCORD_BOT_TOKEN)throw Error('News Discord readback credentials unavailable');
  let url;
  try{url=new URL(DISCORD_WEBHOOK_URL);}catch{throw Error('News webhook destination invalid');}
  const match=url.pathname.match(/^\/api(?:\/v(?:9|10))?\/webhooks\/(\d{17,22})\/[A-Za-z0-9._-]+\/?$/);
  if(url.protocol!=='https:'||!['discord.com','discordapp.com'].includes(url.hostname)||url.port||url.username||url.password||!match)
    throw Error('News webhook destination invalid');
  const thread=url.searchParams.get('thread_id');
  url.search='';
  const metadata=await newsDiscordGet(url.toString());
  if(String(metadata?.id||'')!==match[1]||String(metadata?.guild_id||'')!=='1114967437788577792'||
     !SNOWFLAKE.test(String(metadata?.channel_id||''))||(thread&&!SNOWFLAKE.test(thread)))
    throw Error('News webhook target unverified');
  return {webhookId:match[1],channelId:thread||String(metadata.channel_id)};
}
function newsTitle(title){
  return brandDiscordPayload({embeds:[{title:truncate(title,256)}]}).embeds[0].title;
}
function matchesNewsArticle(message,item){
  return Array.isArray(message?.embeds)&&message.embeds.some(e=>String(e?.url||'')===String(item.url));
}
function verifyNewsDelivery(message,item,target,id){
  const embeds=Array.isArray(message?.embeds)?message.embeds.filter(e=>String(e?.url||'')===String(item.url)):[];
  const postedAt=Date.parse(message?.timestamp||'');
  if(!SNOWFLAKE.test(String(id||''))||String(message?.id||'')!==String(id)||
     String(message?.channel_id||'')!==target.channelId||String(message?.webhook_id||'')!==target.webhookId||
     !Number.isFinite(postedAt)||postedAt>Date.now()+300000||
     embeds.length!==1||String(embeds[0].title||'')!==newsTitle(item.title))
    throw Error('News Discord stored article identity or title mismatch');
  return message;
}
async function findNewsDelivery(item,target){
  let before='',complete=false;
  const found=[];
  // Entire bounded history is required before deciding there was no post.
  // Never interpret an API error or a truncated page as an empty channel.
  for(let n=0;n<60;n++){
    const page=await newsDiscordGet(DISCORD_API+'/channels/'+target.channelId+'/messages?limit=100'+(before?'&before='+before:''),true);
    if(!Array.isArray(page)||page.length>100)throw Error('News Discord history unverified');
    for(const message of page){
      const id=String(message?.id||'');
      if(!SNOWFLAKE.test(id)||String(message?.channel_id||'')!==target.channelId||(before&&BigInt(id)>=BigInt(before)))
        throw Error('News Discord history cursor or channel invalid');
      before=id;
      if(String(message.webhook_id||'')===target.webhookId&&matchesNewsArticle(message,item))found.push(message);
    }
    if(page.length<100){complete=true;break;}
  }
  if(!complete)throw Error('News Discord history exceeds verified read window');
  if(found.length>1)throw Error('Duplicate official News delivery requires operator review');
  return found.length?verifyNewsDelivery(found[0],item,target,found[0].id):null;
}
async function sendVerifiedNews(item){
  const target=await resolveNewsTarget();
  const prior=await findNewsDelivery(item,target);
  if(prior){
    console.log('Existing official News publication verified; recovering checkpoint without reposting.');
    return {message:prior,recovered:true};
  }
  const sent=await sendToDiscord(item);
  if(!SNOWFLAKE.test(String(sent?.id||'')))throw Error('News Discord publication identity unavailable');
  const actual=await newsDiscordGet(DISCORD_API+'/channels/'+target.channelId+'/messages/'+sent.id,true);
  verifyNewsDelivery(actual,item,target,sent.id);
  return {message:actual,recovered:false};
}
async function sendToDiscord(newsItem) {
  if (!DISCORD_WEBHOOK_URL) throw new Error('NEWS_DISCORD_WEBHOOK_URL is missing.');
  let description = newsItem.description || 'A new Kings Logistics news post has been published on TruckersMP.';
  description = truncate(description, 4000);

  const embed = {
    author: { name: 'Kings Logistics' },
    title: truncate(newsItem.title, 256),
    url: newsItem.url,
    description,
    color: KINGS_COLOR
  };
  if (newsItem.publishedAt) {
    const date = new Date(newsItem.publishedAt);
    if (!Number.isNaN(date.getTime())) embed.timestamp = date.toISOString();
  }

  let response;
  try { response = await fetch(webhookWaitUrl(DISCORD_WEBHOOK_URL), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content: 'Kings Logistics just published a news post!',
      embeds: [embed],
      allowed_mentions: { parse: [] }
    }),
    signal: AbortSignal.timeout(15000)
  }); } catch {throw Error('News Discord post outcome unverified; readback required before retry');}
  if (!response.ok) throw new Error(`Discord webhook failed: HTTP ${response.status} - [redacted]`);
  const text = await response.text();

  let message;
  try { message = text ? JSON.parse(text) : null; }
  catch { throw new Error('Discord webhook returned invalid message JSON; readback required before retry'); }
  if (!message?.id || !message?.channel_id) throw new Error('Discord webhook did not return message evidence; refusing to advance News state.');
  console.log(`Discord post sent: ${newsItem.title} (${message.id})`);
  return message;
}

async function checkNews() {
  const news = await getNews();
  const latest = news[0];
  const state = loadState();

  if (!state) {
    console.log('');
    console.log('First run detected. Saving current latest news without posting it to Discord.');
    saveState(latest);
    return { sent: 0, baseline: true, lastId: latest.id };
  }
  if (Number(latest.id) === Number(state.lastId)) {
    console.log('');
    console.log('No new Kings Logistics news found.');
    return { sent: 0, baseline: false, lastId: state.lastId };
  }

  const oldIndex = news.findIndex(item => Number(item.id) === Number(state.lastId));
  let newItems;
  if (oldIndex > 0) newItems = news.slice(0, oldIndex).reverse();
  else {
    console.log('Previous saved news was not found in the current API response.');
    console.log('Only the latest article will be sent.');
    newItems = [latest];
  }

  console.log('');
  console.log(`${newItems.length} new Kings Logistics news post(s) detected.`);
  let sent = 0;
  for (const item of newItems) {
    const delivery = await sendVerifiedNews(item);
    savePublicationEvidence(item, delivery.message);
    saveState(item);
    if(!delivery.recovered)sent += 1;
  }
  return { sent, baseline: false, lastId: Number(newItems.at(-1)?.id || state.lastId) };
}

async function start() {
  console.log('==================================');
  console.log('Kings Logistics News Automation');
  console.log('==================================');
  console.log('');
  const result = await checkNews();
  console.log('');
  console.log(`Kings News check completed successfully. Sent: ${result.sent}.`);
}

start().catch(error => {
  console.error('');
  console.error('Kings News Automation failed:');
  console.error(error);
  process.exit(1);
});
