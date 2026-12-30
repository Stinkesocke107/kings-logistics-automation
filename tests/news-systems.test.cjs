const assert = require('node:assert/strict');
const { test } = require('node:test');
const { sandbox } = require('./sandbox.cjs');

const newsItem = (id, publishedAt) => ({
  id,
  title: `News ${id}`,
  content_summary: `<p>Hello <b>Kings</b> &amp; article ${id}</p>`,
  author: 'Kings Logistics',
  published_at: publishedAt,
  updated_at: publishedAt
});

const validState = (id = 1) => JSON.stringify({
  lastId: id,
  lastTitle: `News ${id}`,
  lastUrl: `https://truckersmp.com/vtc/64284/news/${id}`,
  updatedAt: '2026-09-30T12:00:00.000Z'
});

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

const WEBHOOK='123456789123456789',CHANNEL='123456789123456788';
const NEWS_WEBHOOK='https://discord.com/api/webhooks/'+WEBHOOK+'/synthetic-token';
const fullId=id=>String(100000000000000000n+BigInt(id));
function discordMessage(id) {
  return json({ id:fullId(id), channel_id:CHANNEL });
}

function isDiscordWebhook(url) {
  return String(url).startsWith(NEWS_WEBHOOK) && String(url).includes('wait=true');
}
function newsSandbox(options={}){
 const messages=[...(options.previousMessages||[])];
 const instance=sandbox('news.js',{...options,env:{...options.env,NEWS_DISCORD_WEBHOOK_URL:NEWS_WEBHOOK},fetch:async(url,init={})=>{
   const method=init.method||'GET';
   if(url===NEWS_WEBHOOK&&method==='GET')
     return json({id:WEBHOOK,guild_id:'1114967437788577792',channel_id:CHANNEL});
   if(url.startsWith('https://discord.com/api/v10/channels/'+CHANNEL+'/messages?')){
     if(options.badHistory)return json({error:true});
     const before=new URL(url).searchParams.get('before');
     return json(messages.filter(m=>!before||BigInt(m.id)<BigInt(before)).slice(0,100));
   }
   if(url.startsWith('https://discord.com/api/v10/channels/'+CHANNEL+'/messages/')){
     const message=messages.find(m=>m.id===url.split('/').at(-1));
     if(!message||options.failReadback)return json({},404);
     return json(message);
   }
   if(!options.fetch)throw Error('Unexpected mocked route');
   const response=await options.fetch(url,init);
   if(isDiscordWebhook(url)&&method==='POST'&&response.ok){
     let body;
     try{body=await response.clone().json();}catch{}
     if(body?.id&&!options.dropDelivery){
       const payload=JSON.parse(init.body);
       messages.unshift({...body,webhook_id:WEBHOOK,embeds:payload.embeds,timestamp:'2026-09-30T14:00:00.000Z'});
     }
   }
   return response;
 }});
 return {...instance,messages};
}

test('News state corruption and invalid schemas fail closed without replacing dedupe state', () => {
  const badStates = [
    '{broken',
    JSON.stringify({ lastId: 0, lastTitle: 'x', lastUrl: 'https://truckersmp.com/vtc/64284/news/1', updatedAt: '2026-09-30T12:00:00Z' }),
    JSON.stringify({ lastId: 1, lastTitle: '', lastUrl: 'https://truckersmp.com/vtc/64284/news/1', updatedAt: '2026-09-30T12:00:00Z' }),
    JSON.stringify({ lastId: 1, lastTitle: 'x', lastUrl: 'https://example.com/news/1', updatedAt: '2026-09-30T12:00:00Z' }),
    JSON.stringify({ lastId: 1, lastTitle: 'x', lastUrl: 'https://truckersmp.com/vtc/64284/news/1', updatedAt: 'not-a-date' })
  ];

  for (const raw of badStates) {
    const s = newsSandbox({ files: { 'data/last-news.json': raw } });
    assert.throws(() => s.run('loadState()'), /refusing to reset/);
    assert.equal(s.files.get('data/last-news.json'), raw);
  }
});

test('News first run establishes a baseline and does not replay historical posts', async () => {
  const s = newsSandbox({
    env: { NEWS_DISCORD_WEBHOOK_URL: 'https://discord.test/webhook' },
    fetch: async url => {
      if (url.includes('/vtc/64284/news')) {
        return json({ response: { news: [newsItem(2, '2026-09-30T12:00:00Z'), newsItem(1, '2026-09-29T12:00:00Z')] } });
      }
      throw new Error(`Unexpected network request: ${url}`);
    }
  });

  const result = await s.run('checkNews()');
  assert.equal(result.sent, 0);
  assert.equal(result.baseline, true);
  const state = JSON.parse(s.files.get('data/last-news.json'));
  assert.equal(state.lastId, 2);
  assert.equal(s.calls.filter(call => isDiscordWebhook(call.url)).length, 0);
  assert.equal(s.files.has('data/news-publication-state.json'), false);
});

test('News sends unseen articles oldest to newest and checkpoints every successful Discord message', async () => {
  let discordAttempt = 0;
  const s = newsSandbox({
    env: { NEWS_DISCORD_WEBHOOK_URL: 'https://discord.test/webhook' },
    files: { 'data/last-news.json': validState(1) },
    fetch: async (url, options = {}) => {
      if (url.includes('/vtc/64284/news')) {
        return json({ response: { news: [
          newsItem(3, '2026-09-30T13:00:00Z'),
          newsItem(2, '2026-09-30T12:30:00Z'),
          newsItem(1, '2026-09-30T12:00:00Z')
        ] } });
      }
      if (isDiscordWebhook(url)) {
        discordAttempt += 1;
        if (discordAttempt === 2) return new Response('temporary Discord failure', { status: 500 });
        return discordMessage(discordAttempt === 1 ? '2002' : '3003', '555');
      }
      throw new Error(`Unexpected network request: ${url}`);
    }
  });

  await assert.rejects(s.run('checkNews()'), /Discord webhook failed: HTTP 500/);
  assert.equal(JSON.parse(s.files.get('data/last-news.json')).lastId, 2);
  let evidence = JSON.parse(s.files.get('data/news-publication-state.json'));
  assert.equal(evidence.articleId, 2);
  assert.equal(evidence.discordMessageId, fullId('2002'));
  assert.equal(evidence.discordChannelId, CHANNEL);

  const resumed = await s.run('checkNews()');
  assert.equal(resumed.sent, 1);
  assert.equal(resumed.lastId, 3);
  assert.equal(JSON.parse(s.files.get('data/last-news.json')).lastId, 3);
  evidence = JSON.parse(s.files.get('data/news-publication-state.json'));
  assert.equal(evidence.articleId, 3);
  assert.equal(evidence.discordMessageId, fullId('3003'));

  const discordCalls = s.calls.filter(call => isDiscordWebhook(call.url));
  assert.equal(discordCalls.length, 3);
  const titles = discordCalls.map(call => JSON.parse(call.options.body).embeds[0].title);
  assert.deepEqual(titles, ['News 2', 'News 3', 'News 3']);
});

test('News no-change run never posts to Discord or rewrites state', async () => {
  const original = validState(7);
  const s = newsSandbox({
    env: { NEWS_DISCORD_WEBHOOK_URL: 'https://discord.test/webhook' },
    files: { 'data/last-news.json': original },
    fetch: async url => {
      if (url.includes('/vtc/64284/news')) {
        return json({ response: { news: [newsItem(7, '2026-09-30T12:00:00Z')] } });
      }
      throw new Error(`Unexpected network request: ${url}`);
    }
  });

  const result = await s.run('checkNews()');
  assert.equal(result.sent, 0);
  assert.equal(s.files.get('data/last-news.json'), original);
  assert.equal(s.calls.filter(call => isDiscordWebhook(call.url)).length, 0);
});

test('News missing prior API article sends only current latest to prevent replay spam', async () => {
  const s = newsSandbox({
    env: { NEWS_DISCORD_WEBHOOK_URL: 'https://discord.test/webhook' },
    files: { 'data/last-news.json': validState(1) },
    fetch: async (url, options = {}) => {
      if (url.includes('/vtc/64284/news')) {
        return json({ response: { news: [
          newsItem(10, '2026-09-30T14:00:00Z'),
          newsItem(9, '2026-09-30T13:00:00Z')
        ] } });
      }
      if (isDiscordWebhook(url)) return discordMessage('1010', '555');
      throw new Error(`Unexpected network request: ${url}`);
    }
  });

  const result = await s.run('checkNews()');
  assert.equal(result.sent, 1);
  assert.equal(result.lastId, 10);
  assert.equal(s.calls.filter(call => isDiscordWebhook(call.url)).length, 1);
  assert.equal(JSON.parse(s.files.get('data/news-publication-state.json')).articleId, 10);
});

test('News formatting strips HTML, respects Discord limits, disables mentions and captures message evidence', async () => {
  const s = newsSandbox({
    env: { NEWS_DISCORD_WEBHOOK_URL: 'https://discord.test/webhook?existing=1' },
    fetch: async (url, options = {}) => {
      if (isDiscordWebhook(url)) return discordMessage('5555', '777');
      throw new Error(`Unexpected network request: ${url}`);
    }
  });

  assert.equal(s.run(`cleanText('<p>Hello<br>World &amp; &lt;Kings&gt;</p>')`), 'Hello\nWorld & <Kings>');
  assert.equal(s.run(`truncate('abcdef', 5)`), 'ab...');
  assert.ok(s.run(`webhookWaitUrl('https://discord.test/webhook?existing=1')`).includes('existing=1'));
  assert.ok(s.run(`webhookWaitUrl('https://discord.test/webhook?existing=1')`).includes('wait=true'));

  const message = await s.run(`sendToDiscord({
    id:55,
    title:'@everyone ' + 'T'.repeat(300),
    description:'@here ' + 'D'.repeat(5000),
    publishedAt:'2026-09-30T12:00:00Z',
    url:'https://truckersmp.com/vtc/64284/news/55'
  })`);

  assert.equal(message.id, fullId('5555'));
  const call = s.calls.find(call => String(call.url).includes('wait=true'));
  const body = JSON.parse(call.options.body);
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  assert.ok(body.embeds[0].title.length <= 256);
  assert.ok(body.embeds[0].description.length <= 4000);
  assert.equal(body.embeds[0].timestamp, '2026-09-30T12:00:00.000Z');
});

test('News refuses to advance dedupe state when Discord does not return message evidence', async () => {
  const original = validState(1);
  const s = newsSandbox({
    env: { NEWS_DISCORD_WEBHOOK_URL: 'https://discord.test/webhook' },
    files: { 'data/last-news.json': original },
    fetch: async url => {
      if (url.includes('/vtc/64284/news')) return json({ response: { news: [newsItem(2, '2026-09-30T13:00:00Z'), newsItem(1, '2026-09-30T12:00:00Z')] } });
      if (isDiscordWebhook(url)) return new Response(null, { status: 204 });
      throw new Error(`Unexpected network request: ${url}`);
    }
  });

  await assert.rejects(s.run('checkNews()'), /did not return message evidence/);
  assert.equal(s.files.get('data/last-news.json'), original);
  assert.equal(s.files.has('data/news-publication-state.json'), false);
});

test('News recovers stored delivery after Git checkpoint loss without reposting',async()=>{
 const original=validState(1);
 const s=newsSandbox({files:{'data/last-news.json':original},fetch:async(url,init)=>{
   if(url.includes('/vtc/64284/news'))return json({response:{news:[newsItem(2,'2026-09-30T13:00:00Z'),newsItem(1,'2026-09-30T12:00:00Z')]}});
   if(isDiscordWebhook(url))return discordMessage(2002);
   throw Error('Unexpected route');
 }});
 assert.equal((await s.run('checkNews()')).sent,1);
 s.files.set('data/last-news.json',original);
 s.files.delete('data/news-publication-state.json');
 assert.equal((await s.run('checkNews()')).sent,0);
 assert.equal(JSON.parse(s.files.get('data/last-news.json')).lastId,2);
 assert.equal(s.calls.filter(c=>isDiscordWebhook(c.url)).length,1);
});
test('News invalid history blocks POST; failed stored-message readback blocks checkpoint',async()=>{
 for(const config of [{badHistory:true},{dropDelivery:true},{failReadback:true}]){
   const original=validState(1);
   const s=newsSandbox({...config,files:{'data/last-news.json':original},fetch:async url=>{
     if(url.includes('/vtc/64284/news'))return json({response:{news:[newsItem(2,'2026-09-30T13:00:00Z'),newsItem(1,'2026-09-30T12:00:00Z')]}});
     if(isDiscordWebhook(url))return discordMessage(2002);
     throw Error('Unexpected route');
   }});
   await assert.rejects(s.run('checkNews()'),/history unverified|readback unavailable/);
   assert.equal(s.files.get('data/last-news.json'),original);
   assert.equal(s.files.has('data/news-publication-state.json'),false);
   assert.equal(s.calls.filter(c=>isDiscordWebhook(c.url)).length,config.badHistory?0:1);
 }
});

function proofFixture({articleId=72996,oldId=71252,proofOverride,publicationOverride,dedupeOverride,messageOverride,historyOverride}={}){
 const build=id=>({version:1,articleId:id,title:'News '+id,url:'https://truckersmp.com/vtc/64284/news/'+id,
  articlePublishedAt:'2026-09-30T12:00:00.000Z',postedAt:'2026-09-30T14:00:00.000Z',
  discordMessageId:fullId(id),discordChannelId:CHANNEL});
 const article=build(articleId),old=build(oldId);
 const prior={...old,status:'VERIFIED-LIVE-NEWS',discordWebhookId:WEBHOOK,duplicateMatches:1,verifiedAt:'2026-09-30T15:00:00.000Z',...proofOverride};
 const pub={...article,...publicationOverride};
 const dedupe={lastId:articleId,lastTitle:article.title,lastUrl:article.url,updatedAt:article.postedAt,...dedupeOverride};
 const message={id:article.discordMessageId,channel_id:CHANNEL,webhook_id:WEBHOOK,timestamp:article.postedAt,
  embeds:[{url:article.url,title:article.title}],mention_everyone:false,mentions:[],mention_roles:[],...messageOverride};
 const s=sandbox('news-production-verifier.js',{
  env:{NEWS_DISCORD_WEBHOOK_URL:NEWS_WEBHOOK},
  files:{'data/news-live-proof.json':JSON.stringify(prior),'data/news-publication-state.json':JSON.stringify(pub),
   'data/last-news.json':JSON.stringify(dedupe)},
  fetch:async(url,init={})=>{
   assert.equal(init.method||'GET','GET');
   if(url.includes('/vtc/64284/news'))return json({response:{news:[newsItem(articleId,article.articlePublishedAt)]}});
   if(url.endsWith('/messages/'+article.discordMessageId))return json(message);
   if(url.includes('/messages?limit=100')){
    const before=new URL(url).searchParams.get('before'),list=historyOverride??[message];
    return json(list.filter(m=>!before||BigInt(m.id)<BigInt(before)).slice(0,100));
   }
   throw Error('Unexpected mocked route');
  }
 });
 return {...s,article,prior,report:()=>JSON.parse(s.files.get('output/news-production-verification.json')),
  savedProof:()=>JSON.parse(s.files.get('data/news-live-proof.json'))};
}
test('News verifier must check the newer publication instead of accepting an unrelated historical proof',async()=>{
 const s=proofFixture();
 await s.run('main()');
 assert.equal(s.process.exitCode,0);
 assert.equal(s.report().status,'VERIFIED-LIVE-NEWS');
 assert.equal(s.report().reusedAcceptedProof,false);
 assert.equal(s.report().uniquenessRechecked,true);
 assert.equal(s.savedProof().articleId,72996);
 assert.equal(s.calls.filter(c=>c.url.includes('/vtc/64284/news')).length,1);
 assert.equal(s.calls.filter(c=>c.url.includes('/messages?')).length,1);
});
test('current accepted proof is reused only after exact Discord GET and unchanged journal agreement',async()=>{
 const s=proofFixture({oldId:72996});
 await s.run('main()');
 assert.equal(s.report().status,'VERIFIED-LIVE-NEWS');
 assert.equal(s.report().reusedAcceptedProof,true);
 assert.equal(s.report().currentMessageRechecked,true);
 assert.equal(s.report().uniquenessRechecked,false);
 assert.equal(s.calls.length,1);
 assert.deepEqual(s.savedProof(),s.prior);
 for(const change of [{messageOverride:{embeds:[]}},{messageOverride:{mention_everyone:true}},
  {messageOverride:{channel_id:'123456789123456790'}},{dedupeOverride:{lastId:73333}},
  {dedupeOverride:{lastTitle:'different'}}]){
  const invalid=proofFixture({oldId:72996,...change});
  await invalid.run('main()');
  assert.equal(invalid.process.exitCode,1);
  assert.equal(invalid.report().status,'NEWS-LIVE-PROOF-FAILED');
  assert.deepEqual(invalid.savedProof(),invalid.prior);
 }
});
test('new News proof rejects duplicate official delivery even beyond first history page',async()=>{
 const s0=proofFixture();
 const msg={id:s0.article.discordMessageId,channel_id:CHANNEL,webhook_id:WEBHOOK,timestamp:s0.article.postedAt,
  embeds:[{url:s0.article.url,title:s0.article.title}],mention_everyone:false,mentions:[],mention_roles:[]};
 const newer=Array.from({length:100},(_,i)=>({...msg,id:String(BigInt(msg.id)+BigInt(100-i)),embeds:[]}));
 const duplicate={...msg,id:String(BigInt(msg.id)-1n)};
 const s=proofFixture({historyOverride:[...newer,msg,duplicate]});
 await s.run('main()');
 assert.equal(s.process.exitCode,1);
 assert.equal(s.report().duplicateMatches,2);
 assert.equal(s.report().status,'NEWS-LIVE-PROOF-FAILED');
 assert.deepEqual(s.savedProof(),s.prior);
 assert.equal(s.calls.filter(c=>c.url.includes('/messages?')).length,2);
});
test('accepted proof cannot hide a missing or invalid current publication',async()=>{
 for(const variant of ['missing','invalid','behind']){
  const s=proofFixture({...(variant==='invalid'?{publicationOverride:{url:'https://truckersmp.com/vtc/64284/news/1'}}:variant==='behind'?{articleId:71252,oldId:72996}:{})});
  if(variant==='missing')s.files.delete('data/news-publication-state.json');
  await s.run('main()');
  assert.equal(s.process.exitCode,1);
  assert.equal(s.report().status,'NEWS-LIVE-PROOF-FAILED');
  assert.deepEqual(s.savedProof(),s.prior);
 }
});
