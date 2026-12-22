const {installDiscordBranding,brandDiscordPayload}=require('./kings-branding');
installDiscordBranding();
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const fs = require('fs');
const path = require('path');
const {confirmedChannelTarget,resolveChannelReference}=require('./kings-discord-channel-source');

const ROOT = __dirname;
const HEALTH_FILE = path.join(ROOT, 'data', 'system-health.json');
const STATE_FILE = path.join(ROOT, 'data', 'system-alerts-state.json');

const DISCORD_API = 'https://discord.com/api/v10';
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || null;
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || '1114967437788577792';
const SYSTEM_ALERTS_CHANNEL_ID = process.env.SYSTEM_ALERTS_CHANNEL_ID || null;
const ALERT_TARGET=confirmedChannelTarget('system-alerts');

const WARNING_CONFIRMATIONS = 2;
let resolvedWriteChannelId = null;

if (!DISCORD_BOT_TOKEN) {
  console.error('DISCORD_BOT_TOKEN is missing.');
  process.exit(1);
}

function nowISO() {
  return new Date().toISOString();
}

function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid JSON in ${path.relative(ROOT, file)}: ${error.message}`);
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp=file+'.tmp-'+process.pid;
  try { fs.writeFileSync(temp, JSON.stringify(value,null,2)+'\n','utf8'); fs.renameSync(temp,file); }
  finally { if(fs.existsSync(temp))fs.unlinkSync(temp); }
}


function severityRank(value) {
  return value === 'critical' ? 2 : value === 'warning' ? 1 : 0;
}

function compactDetails(details) {
  if (!details) return null;
  if (Array.isArray(details)) {
    const text = details.slice(0, 5).map(String).join(', ');
    return details.length > 5 ? `${text} (+${details.length - 5} more)` : text;
  }
  if (typeof details === 'object') {
    const entries = Object.entries(details)
      .filter(([, value]) => value !== null && value !== undefined)
      .slice(0, 5)
      .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
    return entries.join(' • ') || null;
  }
  return String(details);
}

async function discord(pathname, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();

  // HARD SAFETY GUARD:
  // System Alerts may only read Discord and POST technical messages to the
  // resolved system-alerts channel. It can never change members, roles,
  // permissions, channels, bans, kicks, or personnel data.
  if (method !== 'GET') {
    const messagePath = pathname.match(/^\/channels\/(\d+)\/messages$/);
    const allowed =
      messagePath &&
      resolvedWriteChannelId &&
      messagePath[1] === String(resolvedWriteChannelId) &&
      method === 'POST';

    if (!allowed) {
      throw new Error(`Safety guard blocked Discord write: ${method} ${pathname}`);
    }
  }

  const headers = {
    Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
    'User-Agent': 'Kings Logistics System Alerts/1.0'
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${DISCORD_API}${pathname}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15000)
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Discord API ${response.status} on ${method} (response details withheld).`);
  }
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

async function resolveSystemAlertsChannel() {
  resolvedWriteChannelId=null;
  if(SYSTEM_ALERTS_CHANNEL_ID&&String(SYSTEM_ALERTS_CHANNEL_ID)!==ALERT_TARGET.id)
    throw new Error('System Alerts configured replacement channel is not approved; no Discord write performed.');
  const channels=await discord(`/guilds/${DISCORD_GUILD_ID}/channels`);
  const result=resolveChannelReference(ALERT_TARGET,channels,DISCORD_GUILD_ID);
  if(result.status!=='resolved')throw new Error('System Alerts confirmed channel unverified ('+result.reason+'); no write performed.');
  resolvedWriteChannelId=String(result.channel.id);
  return result.channel;
}

function emptyState() {
  return {
    version: 1,
    mode: 'technical-alerts-only',
    active: {},
    pending: {}
  };
}

function normalizeBaseState(value) {
  if (value === null || value === undefined) return emptyState();
  const dictionary=v=>v&&typeof v==='object'&&!Array.isArray(v);
  if (!dictionary(value)||value.version!==1||value.mode!=='technical-alerts-only'||
      !dictionary(value.active)||!dictionary(value.pending))
    throw new Error('Invalid System Alerts journal; refusing to reset.');
  const active=Object.create(null),pending=Object.create(null);
  for(const [id,item] of Object.entries(value.active)){
    if(!id||!dictionary(item)||!['critical','warning'].includes(item.severity)||
        !Number.isFinite(Date.parse(item.firstAlertedAt||'')))
      throw new Error('Invalid active System Alerts journal entry.');
    active[id]={...item};
  }
  for(const [id,item] of Object.entries(value.pending)){
    if(!id||Object.hasOwn(active,id)||!dictionary(item)||
       !Number.isInteger(item.count)||item.count<1||item.count>=WARNING_CONFIRMATIONS||
       !Number.isFinite(Date.parse(item.firstSeenAt||''))||
       (item.lastSeenAt!==undefined&&!Number.isFinite(Date.parse(item.lastSeenAt))))
      throw new Error('Invalid pending System Alerts journal entry.');
    pending[id]={...item};
  }
  return {version:1,mode:'technical-alerts-only',active,pending};
}

function normalizeState(value) {
  const base=normalizeBaseState(value);
  if(value&&Object.hasOwn(value,'outbox')){
    if(!value.outbox)throw Error('Invalid System Alerts outbox; refusing to reset.');
    base.outbox=validateOutbox(base,value.outbox);
  }
  return base;
}

function normalizedIssue(item) {
  return {
    id: String(item.id || '').trim(),
    severity: item.severity === 'critical' ? 'critical' : 'warning',
    system: String(item.system || 'Kings System').trim(),
    message: String(item.message || 'Technical health issue detected.').trim(),
    details: item.details ?? null
  };
}

function validateHealthForAlerts(health){
  if(!health||!Array.isArray(health.issues)||!health.summary||
      !['HEALTHY','DEGRADED','UNHEALTHY'].includes(health.status)||
      !Number.isFinite(Date.parse(health.checkedAt||'')))
    throw new Error('Incomplete monitoring health report; alerts and resolutions blocked.');
  const ids=new Set();
  for(const item of health.issues){
    if(typeof item?.id!=='string'||!item.id.trim()||ids.has(item.id.trim())||
        !['critical','warning'].includes(item.severity))
      throw new Error('Invalid or duplicate monitoring finding; alerts and resolutions blocked.');
    ids.add(item.id.trim());
  }
  const critical=health.issues.filter(item=>item.severity==='critical').length;
  const warnings=health.issues.filter(item=>item.severity==='warning').length;
  if(health.summary.criticalIssues!==critical||health.summary.warnings!==warnings||
      (health.status==='HEALTHY')!==(critical+warnings===0)||
      (health.status==='UNHEALTHY'&&critical===0))
    throw new Error('Monitoring health counts conflict; alerts and resolutions blocked.');
}
function processHealth(health, previousState) {
  validateHealthForAlerts(health);
  const state = normalizeState(previousState);
  if(state.outbox)throw Error('Pending System Alerts outbox must be reconciled before processing new health.');
  const currentIssues = (Array.isArray(health?.issues) ? health.issues : [])
    .map(normalizedIssue)
    .filter((item) => item.id);
  const currentById = new Map(currentIssues.map((item) => [item.id, item]));

  const alerts = [];
  const escalations = [];
  const resolved = [];
  let changed = false;
  const checkedAt = health?.checkedAt || nowISO();

  // Resolve issues that were previously alerted but are no longer present.
  for (const [id, previous] of Object.entries(state.active)) {
    if (currentById.has(id)) continue;
    resolved.push({
      id,
      severity: previous.severity || 'warning',
      system: previous.system || 'Kings System',
      message: previous.message || id,
      firstAlertedAt: previous.firstAlertedAt || null
    });
    delete state.active[id];
    changed = true;
  }

  // Clear pending warnings that disappeared before confirmation.
  for (const id of Object.keys(state.pending)) {
    if (currentById.has(id)) continue;
    delete state.pending[id];
    changed = true;
  }

  for (const item of currentIssues) {
    const active = state.active[item.id];

    if (active) {
      if (severityRank(item.severity) > severityRank(active.severity)) {
        escalations.push(item);
        state.active[item.id] = {
          ...active,
          severity: item.severity,
          system: item.system,
          message: item.message,
          details: item.details,
          escalatedAt: checkedAt
        };
        changed = true;
      }
      continue;
    }

    if (item.severity === 'critical') {
      alerts.push(item);
      state.active[item.id] = {
        severity: item.severity,
        system: item.system,
        message: item.message,
        details: item.details,
        firstAlertedAt: checkedAt
      };
      if (state.pending[item.id]) delete state.pending[item.id];
      changed = true;
      continue;
    }

    const pending = state.pending[item.id];
    // Retrying the same report is not a second independent observation.
    if(pending&&Date.parse(checkedAt)<=Date.parse(pending.lastSeenAt||pending.firstSeenAt))continue;
    const count = Number(pending?.count || 0) + 1;
    if (count >= WARNING_CONFIRMATIONS) {
      alerts.push(item);
      state.active[item.id] = {
        severity: item.severity,
        system: item.system,
        message: item.message,
        details: item.details,
        firstAlertedAt: checkedAt
      };
      delete state.pending[item.id];
      changed = true;
    } else {
      state.pending[item.id] = {
        count,
        firstSeenAt: pending?.firstSeenAt || checkedAt,
        lastSeenAt: checkedAt,
        system: item.system,
        message: item.message
      };
      changed = true;
    }
  }

  return { state, alerts, escalations, resolved, changed };
}

function issueLines(items, limit = 8) {
  const lines = [];
  for (const item of items.slice(0, limit)) {
    const icon = item.severity === 'critical' ? '❌' : '⚠️';
    lines.push(`${icon} **${item.system}** — ${item.message}`);
    const details = compactDetails(item.details);
    if (details) lines.push(`↳ ${details}`);
  }
  if (items.length > limit) lines.push(`…and **${items.length - limit}** more technical finding(s).`);
  return lines.join('\n');
}

function resolvedLines(items, limit = 10) {
  const lines = items.slice(0, limit).map((item) => `✅ **${item.system}** — ${item.message}`);
  if (items.length > limit) lines.push(`…and **${items.length - limit}** more resolved finding(s).`);
  return lines.join('\n');
}

// An outbox is written into the EXISTING technical journal, before any POST.
// A persisted 'attempted' batch can only be reconciled with Discord history;
// no time-based or transport retry can turn an unknown outcome into a new POST.
const ID=/^\d{17,22}$/;
const HEX=/^[a-f0-9]{64}$/;
const batchKinds=['alert','escalation','resolved'];
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const copy=value=>JSON.parse(JSON.stringify(value));

function buildBatch(kind,items,health) {
  if(!items.length)return null;
  const hasCritical=items.some(item=>item.severity==='critical');
  const resolved=kind==='resolved';
  const title=resolved?'✅ Kings System Alert — Resolved':kind==='escalation'?
    '🚨 Kings System Alert — Escalated':hasCritical?'🚨 Kings System Alert — Critical':'⚠️ Kings System Alert — Warning';
  const embed={
    title,description:resolved?resolvedLines(items):issueLines(items),
    color:resolved?0x57f287:hasCritical?0xed4245:0xfee75c,
    fields:[resolved?{
      name:'Monitoring Status at Observation',
      value:'**'+String(health.status)+'** • Critical: **'+Number(health.summary.criticalIssues)+'** • Warnings: **'+Number(health.summary.warnings)+'**',
      inline:false
    }:{
      name:'Action',
      value:'Technical review is required. Kings Systems will keep monitoring and will post once the issue is resolved.',
      inline:false
    }],
    footer:{text:resolved?'Kings Logistics • System Monitoring • Resolved automatically':'Kings Logistics • System Monitoring • Technical only'},
    timestamp:new Date(health.checkedAt).toISOString()
  };
  return {kind,items:items.map(x=>({id:x.id,severity:x.severity})),embed,status:'planned'};
}

function planHash(base,plan) {
  // Status/receipt changes do not alter the frozen delivery identity.
  return digest({base:normalizeBaseState(base),observedAt:plan.observedAt,next:plan.next,
    batches:plan.batches.map(({kind,items,embed})=>({kind,items,embed}))});
}

function validateOutbox(base,plan) {
  const bad=()=>{throw Error('Invalid System Alerts outbox; refusing to send or reset.');};
  if(!plan||plan.version!==1||!HEX.test(plan.id||'')||!Number.isFinite(Date.parse(plan.observedAt))||
     !plan.next||Object.hasOwn(plan.next,'outbox')||!Array.isArray(plan.batches)||
     plan.batches.length<1||plan.batches.length>batchKinds.length)bad();
  const next=normalizeBaseState(plan.next);
  const seen=new Set(),ids=new Set();
  for(const batch of plan.batches){
    if(!batch||!batchKinds.includes(batch.kind)||seen.has(batch.kind)||
       !['planned','attempted','verified'].includes(batch.status)||
       !Array.isArray(batch.items)||!batch.items.length||
       (batch.status==='verified'?!HEX.test(batch.receiptHash||''):batch.receiptHash!==undefined)||batch.messageId!==undefined)bad();
    seen.add(batch.kind);
    const e=batch.embed;
    const validTitle=batch.kind==='resolved'?e?.title==='✅ Kings System Alert — Resolved':
      batch.kind==='escalation'?e?.title==='🚨 Kings System Alert — Escalated':
      ['🚨 Kings System Alert — Critical','⚠️ Kings System Alert — Warning'].includes(e?.title);
    if(!validTitle||typeof e.description!=='string'||e.description.length>4096||
       ![0x57f287,0xed4245,0xfee75c].includes(e.color)||
       !Array.isArray(e.fields)||e.fields.length!==1||
       typeof e.fields[0]?.name!=='string'||typeof e.fields[0]?.value!=='string'||
       e.fields[0].inline!==false||
       e.footer?.text!==(batch.kind==='resolved'?'Kings Logistics • System Monitoring • Resolved automatically':'Kings Logistics • System Monitoring • Technical only')||
       e.timestamp!==new Date(plan.observedAt).toISOString()||
       Object.keys(e).sort().join(',')!=='color,description,fields,footer,timestamp,title'||
       Object.keys(e.fields[0]).sort().join(',')!=='inline,name,value'||Object.keys(e.footer).join(',')!=='text')bad();
    for(const item of batch.items){
      if(!item||typeof item.id!=='string'||!item.id||ids.has(item.id)||!['critical','warning'].includes(item.severity))bad();
      ids.add(item.id);
      if(batch.kind==='alert'&&(!next.active[item.id]||base.active[item.id]))bad();
      if(batch.kind==='escalation'&&(!base.active[item.id]||!next.active[item.id]||item.severity!=='critical'))bad();
      if(batch.kind==='resolved'&&(!base.active[item.id]||next.active[item.id]))bad();
    }
  }
  if(planHash(base,plan)!==plan.id)bad();
  return copy(plan);
}

function prepareDelivery(health,previousState) {
  const base=normalizeState(previousState);
  if(base.outbox)return {state:base,changed:false,resuming:true};
  const result=processHealth(health,base);
  const batches=[
    buildBatch('alert',result.alerts,health),buildBatch('escalation',result.escalations,health),
    buildBatch('resolved',result.resolved,health)
  ].filter(Boolean);
  if(!batches.length)return {state:result.state,changed:result.changed||!previousState,resuming:false};
  const plan={version:1,observedAt:new Date(health.checkedAt).toISOString(),next:result.state,batches};
  plan.id=planHash(base,plan);
  return {state:{...base,outbox:plan},changed:true,resuming:false};
}

function batchReference(plan,batch){return 'KSA-'+digest([plan.id,batch.kind]).slice(0,32);}
// Do not persist private technical-channel message IDs in the repository.
function receiptHash(plan,batch,id){return digest(['alert-receipt',plan.id,batch.kind,String(id)]);}
function expectedEmbed(plan,batch){
  const e=copy(batch.embed);
  e.footer.text+=' • Ref: '+batchReference(plan,batch);
  return brandDiscordPayload({embeds:[e]}).embeds[0];
}
function expectedPayload(plan,batch){
  return {embeds:[expectedEmbed(plan,batch)],allowed_mentions:{parse:[]},
    nonce:digest(['kings-system-alerts',plan.id,batch.kind]).slice(0,24),enforce_nonce:true};
}
function ownedMessage(message,channelId,botId){
  return ID.test(String(message?.id||''))&&String(message.channel_id)===String(channelId)&&
    message.author?.bot===true&&String(message.author.id)===String(botId)&&!message.webhook_id;
}
function embedMatches(actual,expected){
  return actual?.title===expected.title&&actual.description===expected.description&&actual.color===expected.color&&
    actual.footer?.text===expected.footer.text&&Date.parse(actual.timestamp)===Date.parse(expected.timestamp)&&
    !['url','image','thumbnail','author','video','provider'].some(key=>actual[key]!=null)&&
    Array.isArray(actual.fields)&&actual.fields.length===expected.fields.length&&expected.fields.every((f,i)=>
      actual.fields[i]?.name===f.name&&actual.fields[i]?.value===f.value&&Boolean(actual.fields[i]?.inline)===f.inline);
}
async function readVerifiedAlert(transport,channelId,botId,id,expected){
  if(!ID.test(String(id||'')))throw Error('System Alerts message ID unverified.');
  const m=await transport('/channels/'+channelId+'/messages/'+id);
  if(!ownedMessage(m,channelId,botId)||String(m.id)!==String(id)||
      m.content!==''||!Array.isArray(m.attachments)||m.attachments.length!==0||
      m.mention_everyone!==false||!Array.isArray(m.mentions)||m.mentions.length!==0||
      !Array.isArray(m.mention_roles)||m.mention_roles.length!==0||
      !Array.isArray(m.embeds)||m.embeds.length!==1||!embedMatches(m.embeds[0],expected))
    throw Error('System Alerts stored message readback unverified; journal retained.');
  return String(m.id);
}
async function findAlertReceipt(transport,channelId,botId,plan,batch){
  const ref=batchReference(plan,batch),expected=expectedEmbed(plan,batch);
  const cutoff=Date.parse(plan.observedAt)-5*60_000;
  let before=null,complete=false;
  const matches=[];
  // Bound the read to the possible delivery window, never treat a truncated
  // or malformed history as evidence that no message exists.
  for(let page=0;page<10;page++){
    const rows=await transport('/channels/'+channelId+'/messages?limit=100'+(before?'&before='+before:''));
    if(!Array.isArray(rows)||rows.length>100)throw Error('System Alerts history unverified.');
    let last=before,oldest=Infinity;
    for(const row of rows){
      const id=String(row?.id||''),at=Date.parse(row?.timestamp);
      if(!ID.test(id)||String(row.channel_id)!==String(channelId)||
         (last&&BigInt(id)>=BigInt(last))||!Number.isFinite(at))throw Error('System Alerts history unverified.');
      last=id;oldest=Math.min(oldest,at);
      if(String(row.author?.id||'')===String(botId)&&row.embeds?.some(e=>
          String(e.footer?.text||'').endsWith(' • Ref: '+ref))){
        if(!ownedMessage(row,channelId,botId))throw Error('System Alerts receipt ownership unverified.');
        matches.push(id);
      }
    }
    if(rows.length<100||oldest<cutoff){complete=true;break;}
    if(!last||last===before)throw Error('System Alerts history pagination stalled.');
    before=last;
  }
  if(!complete)throw Error('System Alerts complete history window unverified.');
  if(matches.length>1)throw Error('Duplicate System Alerts receipts; manual review required.');
  return matches.length?readVerifiedAlert(transport,channelId,botId,matches[0],expected):null;
}
function batchStillJustified(health,batch){
  const current=new Map(health.issues.map(x=>[x.id,x.severity]));
  return batch.items.every(i=>batch.kind==='resolved'?!current.has(i.id):current.get(i.id)===i.severity);
}

// Injection is only for local tests. Production uses the existing Git state
// owner and safe push callback; no Discord mutation is enabled elsewhere.
async function deliverOutbox({state,health,channelId,botId,transport,persist}){
  let journal=normalizeState(state);
  if(!journal.outbox)return journal;
  if(!ID.test(String(botId||''))||String(channelId)!==ALERT_TARGET.id)throw Error('System Alerts delivery identity unverified.');
  const plan=journal.outbox;
  for(const batch of plan.batches){
    const expected=expectedEmbed(plan,batch);
    if(batch.status==='verified'){
      const verified=await findAlertReceipt(transport,channelId,botId,plan,batch);
      if(!verified||receiptHash(plan,batch,verified)!==batch.receiptHash)
        throw Error('Previously verified System Alerts receipt missing or replaced; manual review required.');
      continue;
    }
    let id=await findAlertReceipt(transport,channelId,botId,plan,batch);
    if(!id){
      if(batch.status==='attempted')throw Error('Previous System Alerts POST outcome unknown; manual review required, no replay.');
      if(!batchStillJustified(health,batch))throw Error('Prepared System Alerts transition no longer matches current observation; manual review required.');
      // The write authorization is durable BEFORE the request. If the runner
      // dies here or the response is lost, the next run cannot send it again.
      batch.status='attempted';
      await persist(copy(journal));
      const created=await transport('/channels/'+channelId+'/messages',{method:'POST',body:expectedPayload(plan,batch)});
      id=await readVerifiedAlert(transport,channelId,botId,created?.id,expected);
    }
    batch.status='verified';batch.receiptHash=receiptHash(plan,batch,id);
    await persist(copy(journal));
    console.log('System Alerts receipt verified: '+batch.kind+' '+batchReference(plan,batch));
  }
  // All three transition types are activated together only with durable receipts.
  const final=normalizeBaseState(plan.next);
  await persist(copy(final));
  console.log('System Alerts durable outbox completed; verified '+plan.batches.length+' batch receipt(s).');
  return final;
}

const JOURNAL_PATH='data/system-alerts-state.json';
function git(args,stdio='pipe'){
  return execFileSync('git',args,{cwd:ROOT,encoding:'utf8',stdio}).toString().trimEnd();
}
function durableGitEnabled(){
  return process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_REF==='refs/heads/main'&&process.env.KINGS_ALERT_DURABLE_GIT==='main';
}
function verifyRemoteJournal(){
  if(!durableGitEnabled())throw Error('System Alerts durable production journal not enabled; no write performed.');
  git(['fetch','origin','main']);
  const remote=git(['show','origin/main:'+JOURNAL_PATH]);
  if(!fs.existsSync(STATE_FILE)||remote!==fs.readFileSync(STATE_FILE,'utf8').trimEnd())
    throw Error('System Alerts local journal differs from durable main state; no write performed.');
}
function persistDurableJournal(state){
  if(!durableGitEnabled())throw Error('System Alerts durable production journal not enabled; no write performed.');
  normalizeState(state);
  const expected=JSON.stringify(state,null,2);
  writeJson(STATE_FILE,state);
  git(['config','user.name','Kings Logistics Automation']);
  git(['config','user.email','actions@users.noreply.github.com']);
  // Monitoring also owns its namespaced API-health updates. Commit them
  // together as required by the existing shared safe-push guard.
  git(['add','-A','--',JOURNAL_PATH,'data/api-health']);
  if(git(['diff','--cached','--name-only'])){
    git(['commit','-m','Update Kings System Alerts durable journal']);
    execFileSync('bash',['scripts/git-safe-push.sh','main'],{cwd:ROOT,stdio:'inherit'});
  }
  git(['fetch','origin','main']);
  const remote=git(['show','origin/main:'+JOURNAL_PATH]);
  if(remote!==expected||fs.readFileSync(STATE_FILE,'utf8').trimEnd()!==expected)
    throw Error('System Alerts durable journal readback mismatch; no Discord write authorized.');
}

async function main() {
  console.log('=================================');
  console.log('Kings System Alerts');
  console.log('=================================');
  const health=readJson(HEALTH_FILE,null);
  validateHealthForAlerts(health);
  const observationAge=Date.now()-Date.parse(health.checkedAt);
  if(observationAge>30*60_000||observationAge<-5*60_000)
    throw Error('Stale or future monitoring observation; alerts and resolutions blocked.');
  verifyRemoteJournal();
  const previousState=readJson(STATE_FILE,null);
  if(!previousState)throw Error('Existing System Alerts journal is missing or null; refusing to reset.');
  const prepared=prepareDelivery(health,previousState);
  const channel=await resolveSystemAlertsChannel();
  console.log('System Alerts channel resolved: #'+channel.name+' ('+channel.id+')');
  const me=await discord('/users/@me');
  if(me?.bot!==true||!ID.test(String(me.id||'')))throw Error('System Alerts bot identity unverified; no post.');
  if(prepared.changed)persistDurableJournal(prepared.state);
  const plan=prepared.state.outbox;
  const final=await deliverOutbox({state:prepared.state,health,channelId:channel.id,botId:me.id,transport:discord,persist:persistDurableJournal});
  console.log('Health status: '+health.status);
  console.log('New alerts: '+(plan?.batches.find(b=>b.kind==='alert')?.items.length||0));
  console.log('Escalations: '+(plan?.batches.find(b=>b.kind==='escalation')?.items.length||0));
  console.log('Resolved alerts: '+(plan?.batches.find(b=>b.kind==='resolved')?.items.length||0));
  console.log('Pending warning confirmations: '+Object.keys(final.pending).length);
  console.log('Active alerted issues: '+Object.keys(final.active).length);
  console.log('System Alerts durable delivery '+(plan?'verified':'not required')+'. Safety: technical Discord messages only.');
}

main().catch((error) => {
  console.error('Kings System Alerts failed:', error.message);
  process.exit(1);
});
