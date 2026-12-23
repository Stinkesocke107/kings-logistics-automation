'use strict';
// Same Driver Management/LOA workflow and encrypted stores, now Discord-only.
// Old state is preserved inside the authenticated archive. No personnel action.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {readNewCommands}=require('./discord-command-cursor');
const {decodeState,statusOfLeave,planLegacyLeaveMigration,readScope,LEADERSHIP}=require('./driver-management-discord-migration');
const ID=/^[1-9]\d{16,19}$/;
const SOURCE='discord-kings-driver-role';
const M='kings-driver-management-v1',L='kings-driver-loa-v1';
const STORE='data';
function requireState(ok){if(!ok)throw Error('Discord Driver Management state invalid; no state reset.');}
function encrypt(value,secret,domain,version){
  requireState(typeof secret==='string'&&secret.length>=32);
  const iv=crypto.randomBytes(12),key=crypto.createHash('sha256').update(domain+'\0').update(secret).digest();
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return {version,encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),
    authTag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
}
function migrate(management,loa,identities,now){
  if(management?.version===4&&management.source===SOURCE&&loa?.version===2&&loa.source===SOURCE){
    validate(management,loa);return {management,loa,migrated:false};
  }
  requireState(management?.version===3&&Array.isArray(management.drivers)&&loa?.version===1);
  const plan=planLegacyLeaveMigration(loa,identities,now.getTime());
  if(plan.held.length)throw Error('An approved legacy LOA requires human review; no cutover.');
  const transferred=plan.transferable.map(p=>{
    const old=loa.leaves.find(l=>l.id===p.leaveId);
    return {id:old.id,discordId:p.discordId,startAt:old.startAt,endAt:old.endAt,
      createdAt:old.createdAt??null,createdByDiscordUserId:old.createdByDiscordUserId??null,
      closedAt:old.closedAt??null,closedByDiscordUserId:old.closedByDiscordUserId??null};
  });
  const result={management:{source:SOURCE,version:4,initializedAt:now.toISOString(),drivers:[],legacyArchive:management},
    loa:{source:SOURCE,version:2,initializedAt:now.toISOString(),lastProcessedMessageId:loa.lastProcessedMessageId??null,
      leaves:transferred,pending:[],legacyArchive:loa},migrated:true};
  validate(result.management,result.loa);return result;
}
function validate(management,loa){
  requireState(management?.source===SOURCE&&management.version===4&&Array.isArray(management.drivers)&&
    management.legacyArchive?.version===3&&Array.isArray(management.legacyArchive.drivers)&&
    loa?.source===SOURCE&&loa.version===2&&loa.legacyArchive?.version===1&&Array.isArray(loa.legacyArchive.leaves)&&
    (loa.lastProcessedMessageId===null||typeof loa.lastProcessedMessageId==='string'&&/^\d{1,20}$/.test(loa.lastProcessedMessageId))&&
    Array.isArray(loa.leaves)&&Array.isArray(loa.pending)&&loa.pending.length<=50);
  const ids=new Set(),pending=new Set();
  for(const l of loa.leaves){
    requireState(typeof l?.id==='string'&&l.id.length>0&&typeof l.discordId==='string'&&ID.test(l.discordId)&&!ids.has(l.id));
    statusOfLeave(l,Date.now());ids.add(l.id);
  }
  for(const r of loa.pending){
    requireState(typeof r?.commandId==='string'&&ID.test(r.commandId)&&!pending.has(r.commandId)&&typeof r.text==='string'&&r.text.length<=1700);
    pending.add(r.commandId);
  }
}
function parseId(s){const match=/^(?:<@!?([1-9]\d{16,19})>|([1-9]\d{16,19}))$/.exec(s||'');return match?(match[1]||match[2]):null;}
function dateAt(s,end=false){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s||''))return null;
  const d=new Date(s+(end?'T23:59:59.999Z':'T00:00:00.000Z'));
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s?d:null;
}
const open=(l,now)=>['active','scheduled'].includes(statusOfLeave(l,now));
const day=s=>new Date(s).toISOString().slice(0,10);
function commandResult({message,loa,activeIds,now}){
  const words=message.content.trim().split(/\s+/),action=(words[1]||'help').toLowerCase(),at=now.getTime();
  const status=l=>statusOfLeave(l,at);
  if(action==='help')return '**Driver LOA (Discord only)**\n!loa add DISCORD-ID YYYY-MM-DD\n!loa add DISCORD-ID YYYY-MM-DD YYYY-MM-DD\n!loa remove DISCORD-ID\n!loa list\nA Discord mention also works. No reason, automatic discipline or inactivity requirement.';
  if(action==='list'){
    const leaves=loa.leaves.filter(l=>open(l,at));
    if(!leaves.length)return '**Approved Driver Leave**\nNo active or scheduled LOAs.';
    return '**Approved Driver Leave**\n'+leaves.slice(0,20).map(l=>'<@'+l.discordId+'> — '+status(l)+' • '+day(l.startAt)+' → '+day(l.endAt)).join('\n')+
      (leaves.length>20?'\nAdditional approved leaves: '+(leaves.length-20):'');
  }
  if(!['add','remove'].includes(action))return 'Unknown LOA command. Use !loa help.';
  const id=parseId(words[2]);
  if(!id)return 'Use a Discord user ID or mention, not a platform account ID. Use !loa help.';
  const previous=loa.leaves.filter(l=>l.discordId===id&&open(l,at));
  requireState(previous.length<=1);
  if(action==='remove'){
    if(words.length!==3)return 'Usage: !loa remove DISCORD-ID';
    if(!previous.length)return 'No active or scheduled leave for <@'+id+'>.';
    previous[0].closedAt=now.toISOString();
    previous[0].closedByDiscordUserId=message.author.id;
    return 'Approved leave ended for <@'+id+'>. No personnel or role changes.';
  }
  if(![4,5].includes(words.length))return 'Usage: !loa add DISCORD-ID [START-DATE] END-DATE';
  if(!activeIds.has(id))return 'The Discord member is not a current Kings Driver.';
  if(previous.length)return 'An approved leave already exists for <@'+id+'>. Close it before adding another.';
  const start=words.length===4?now:dateAt(words[3]),end=dateAt(words.at(-1),true);
  const midnight=dateAt(now.toISOString().slice(0,10));
  if(!start||!end||start<midnight||end<start||end<now)return 'Invalid dates. Use YYYY-MM-DD (UTC) and an end date on or after today/start.';
  loa.leaves.push({id:message.id,discordId:id,startAt:start.toISOString(),endAt:end.toISOString(),
    createdAt:now.toISOString(),createdByDiscordUserId:message.author.id,closedAt:null,closedByDiscordUserId:null});
  return 'Approved leave recorded for <@'+id+'> • '+day(start)+' → '+day(end)+' (UTC). No personnel or role changes.';
}
async function processCommands(scope,loa,now){
  const get=scope.get,route='/channels/'+LEADERSHIP+'/messages';
  const page=before=>get(route+'?limit=100'+(before?'&before='+before:''));
  const history=await readNewCommands({channelId:LEADERSHIP,cursor:loa.lastProcessedMessageId,fetchPage:page});
  const authorized=new Set(scope.command.authorizedIds),activeIds=new Set(scope.current.map(m=>m.user.id));
  let count=0;
  for(const message of history.messages){
    if(message.channel_id!==LEADERSHIP||message.author?.bot===true||message.webhook_id||
      message.edited_timestamp!=null||!authorized.has(message.author?.id)||
      !/^!loa(?:\s|$)/i.test(String(message.content||'').trim()))continue;
    if(loa.pending.length>=50)throw Error('Undelivered LOA receipts exceed safe bound; no new state written.');
    if(loa.pending.some(r=>r.commandId===message.id)||loa.leaves.some(l=>l.id===message.id))continue;
    const text=commandResult({message,loa,activeIds,now});
    loa.pending.push({commandId:message.id,text});count++;
  }
  loa.lastProcessedMessageId=history.newestId;
  return count;
}
function project(management,loa,scope,now){
  const active=new Set(scope.current.map(m=>m.user.id));
  const records=scope.register.records;
  management.updatedAt=now.toISOString();
  management.drivers=scope.current.map(m=>({discordId:m.user.id,current:true,
    joinDate:records.has(m.user.id)?records.get(m.user.id).toISOString():null})).sort((a,b)=>a.discordId.localeCompare(b.discordId));
  loa.updatedAt=now.toISOString();
  const activeLeaves=loa.leaves.filter(l=>statusOfLeave(l,now.getTime())==='active');
  const scheduled=loa.leaves.filter(l=>statusOfLeave(l,now.getTime())==='scheduled');
  const activeDriverLeaves=activeLeaves.filter(l=>active.has(l.discordId)).length;
  const registered=management.drivers.filter(d=>d.joinDate!==null).length;
  return {version:4,source:SOURCE,mode:'advisory-only',updatedAt:now.toISOString(),
    currentDrivers:active.size,trialOnly:scope.trials.length,registeredKingsDates:registered,
    unregisteredDrivers:active.size-registered,activeLoa:activeLeaves.length,scheduledLoa:scheduled.length,
    onlineNow:null,onlineObservationStatus:'not-applicable-discord-only',
    activity:{approvedLeave:activeDriverLeaves,unknown:active.size-activeDriverLeaves},
    // Compatibility with the existing aggregate-only public persistence guard.
    // Tenure is owned by the private Loyalty source; no duplicate calculation.
    tenure:{},
    note:'Discord membership and confirmed leave only; no activity or external platform checks, no personnel actions.'};
}
function read(name){return JSON.parse(fs.readFileSync(path.join(__dirname,STORE,name),'utf8'));}
function write(name,value){fs.writeFileSync(path.join(__dirname,STORE,name),JSON.stringify(value,null,2)+'\n');}
function load(secret){return {management:decodeState(read('driver-management.json'),secret,M),loa:decodeState(read('driver-loa.json'),secret,L)};}
async function deliver(scope,loa,token,transport=fetch){
  const route='/channels/'+LEADERSHIP+'/messages';
  // Discovery spans back to the original command, never assumes an old
  // response disappeared just because it is outside the first page.
  for(const r of [...loa.pending]){
    const marker='Kings LOA receipt '+r.commandId;
    const content=r.text+'\n'+marker;
    const h=await readNewCommands({channelId:LEADERSHIP,cursor:r.commandId,
      fetchPage:before=>scope.get(route+'?limit=100'+(before?'&before='+before:''))});
    const matches=h.messages.filter(m=>m.author?.id===scope.bot.id&&m.author.bot===true&&
      !m.webhook_id&&m.channel_id===LEADERSHIP&&String(m.content||'').endsWith('\n'+marker));
    requireState(matches.length<=1);
    let id=matches[0]?.id;
    if(!id){
      const response=await transport('https://discord.com/api/v10'+route,{method:'POST',
        headers:{Authorization:'Bot '+token,'Content-Type':'application/json'},
        body:JSON.stringify({content,allowed_mentions:{parse:[]},nonce:r.commandId,enforce_nonce:true}),
        redirect:'error',signal:AbortSignal.timeout(15000)});
      if(!response?.ok)throw Error('LOA receipt delivery unconfirmed; retry after discovery.');
      id=(await response.json()).id;
    }
    requireState(typeof id==='string'&&ID.test(id));
    const stored=await scope.get(route+'/'+id);
    requireState(stored?.id===id&&stored.author?.id===scope.bot.id&&stored.author.bot===true&&
      !stored.webhook_id&&stored.channel_id===LEADERSHIP&&stored.content===content);
    loa.pending=loa.pending.filter(p=>p.commandId!==r.commandId);
  }
}
async function main(){
  const token=process.env.DISCORD_BOT_TOKEN,secret=process.env.DRIVER_STATE_KEY,mode=process.env.KINGS_DISCORD_MANAGEMENT_MODE;
  requireState(['initialize','apply','deliver','preview'].includes(mode));
  const old=load(secret),scope=await readScope(token),now=new Date();
  const {management,loa,migrated}=migrate(old.management,old.loa,scope.register.identities,now);
  if(mode==='deliver'){
    requireState(!migrated);
    const count=loa.pending.length;
    if(count){
      await deliver(scope,loa,token);
      write('driver-loa.json',encrypt(loa,secret,L,2));
    }
    console.log('Private Discord LOA durable receipts verified: '+count);return;
  }
  const count=mode==='apply'?await processCommands(scope,loa,now):0;
  const summary=project(management,loa,scope,now);
  validate(management,loa);
  if(mode!=='preview'){
    write('driver-management.json',encrypt(management,secret,M,4));
    write('driver-loa.json',encrypt(loa,secret,L,2));
    write('driver-management-summary.json',summary);
  }
  console.log('Discord Driver Management: '+JSON.stringify({mode,migrated,drivers:summary.currentDrivers,
    trial:summary.trialOnly,registered:summary.registeredKingsDates,missing:summary.unregisteredDrivers,
    activeLoa:summary.activeLoa,scheduledLoa:summary.scheduledLoa,commands:count,pending:loa.pending.length,
    legacyDriversPreserved:management.legacyArchive.drivers.length,legacyLoaPreserved:loa.legacyArchive.leaves.length,
    externalApiQueries:0,roleWrites:0,stateWrites:mode==='preview'?0:3}));
}
if(require.main===module)main().catch(()=>{console.error('Discord Driver Management failed closed; private details withheld.');process.exitCode=1;});
module.exports={SOURCE,encrypt,migrate,validate,parseId,dateAt,commandResult,processCommands,project,deliver};
