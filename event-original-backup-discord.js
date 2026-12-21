'use strict';
// Additional encrypted evidence copy ONLY. Never writes to original Event forums,
// changes permissions or deletes messages. All logs contain fixed codes/counts.
const fs=require('node:fs'),crypto=require('node:crypto');
const {openBackup,attachmentURL}=require('./event-original-backup');
const {normalizeRole}=require('./kings-staff-role-source');
const {basePermissions,effectiveChannelPermissions,PERMISSIONS:P}=require('./discord-permission-audit');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const API='https://discord.com/api/v10',ID=/^[1-9]\d{16,19}$/,RUN=/^[1-9]\d{5,19}$/,HEX=/^[a-f0-9]{64}$/;
const GALAXY='697498867754729482',PREFIX='KINGS_EVENT_BACKUP_V1',PART=8*1024*1024,MAX=340*1024*1024,MAX_PARTS=Math.ceil(MAX/PART);
const REQUIRED=P.VIEW_CHANNEL|P.SEND_MESSAGES|P.ATTACH_FILES|P.READ_MESSAGE_HISTORY;
const SAFE=new Set(['CONFIG','ACCESS_UNVERIFIED','ACCESS_BLOCKED','HISTORY_INCOMPLETE','HISTORY_CONFLICT','UPLOAD_UNVERIFIED','READBACK_UNVERIFIED','ARCHIVE_UNVERIFIED','HTTP_401','HTTP_403','HTTP_404','HTTP_429','HTTP_OTHER','TRANSPORT']);
function fail(code){const e=Error('Protected Discord backup unverified');e.code=SAFE.has(code)?code:'ARCHIVE_UNVERIFIED';throw e;}
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const isId=x=>typeof x==='string'&&ID.test(x);
const digits=x=>typeof x==='string'&&/^\d+$/.test(x);
function inspectAccess({guild,roles,members,channel,botId,guildId,channelId}){
 if(!isId(guildId)||!isId(channelId)||!isId(botId)||guild?.id!==guildId||!isId(guild.owner_id)||
  channel?.id!==channelId||channel.guild_id!==guildId||channel.type!==0||
  normalizeRole(channel.name)!=='system backups'||!Array.isArray(channel.permission_overwrites)||
  !Array.isArray(roles)||!Array.isArray(members))fail('ACCESS_UNVERIFIED');
 const rm=new Map(),mm=new Map();
 for(const r of roles){if(!isId(r?.id)||rm.has(r.id)||!digits(r.permissions)||typeof r.name!=='string')fail('ACCESS_UNVERIFIED');rm.set(r.id,r);}
 for(const m of members){if(!isId(m?.user?.id)||mm.has(m.user.id)||!Array.isArray(m.roles)||m.roles.some(id=>!rm.has(id))||new Set(m.roles).size!==m.roles.length)fail('ACCESS_UNVERIFIED');mm.set(m.user.id,m);}
 const ceo=roles.filter(r=>normalizeRole(r.name)==='founder ceo');
 if(ceo.length!==1||!rm.has(guildId)||mm.get(botId)?.user.bot!==true||!mm.has(guild.owner_id)||mm.get(guild.owner_id).user.bot===true)fail('ACCESS_UNVERIFIED');
 const approvedHuman=m=>m&&m.user.bot!==true&&(m.user.id===guild.owner_id||m.roles.includes(ceo[0].id));
 const summary={everyoneDenied:false,unexpectedHumans:0,unexpectedBots:0,otherGrants:0,eligibleDenied:0,galaxyAdmin:0,botRequired:false,botAdmin:false};
 const seen=new Set();
 for(const o of channel.permission_overwrites){
  const k=o?.type+':'+o?.id;
  if(![0,1].includes(o?.type)||!isId(o.id)||seen.has(k)||!digits(o.allow)||!digits(o.deny)||(o.type===0&&!rm.has(o.id)))fail('ACCESS_UNVERIFIED');
  seen.add(k);const a=BigInt(o.allow),d=BigInt(o.deny);if(a&d)fail('ACCESS_UNVERIFIED');
  if(o.type===0&&o.id===guildId)summary.everyoneDenied=Boolean(d&P.VIEW_CHANNEL)&&!(a&P.VIEW_CHANNEL);
  if(a&P.VIEW_CHANNEL){
   const role=rm.get(o.id),botRole=role?.managed===true&&role.tags?.bot_id===botId&&mm.get(botId).roles.includes(o.id);
   if(o.type===0?o.id!==ceo[0].id&&!botRole:o.id!==botId&&!approvedHuman(mm.get(o.id)))summary.otherGrants++;
  }
 }
 for(const m of members){
  const id=m.user.id,base=basePermissions(guildId,m.roles,roles),admin=Boolean(base&P.ADMINISTRATOR);
  const effective=effectiveChannelPermissions(channel,guildId,id,m.roles,base);
  const visible=id===guild.owner_id||admin||Boolean(effective&P.VIEW_CHANNEL);
  if(m.user.bot===true){
   if(id===botId){summary.botAdmin=admin;summary.botRequired=admin||(effective&REQUIRED)===REQUIRED;}
   else if(id===GALAXY&&admin)summary.galaxyAdmin++;
   else if(visible)summary.unexpectedBots++;
  }else if(approvedHuman(m)){if(!visible)summary.eligibleDenied++;}
  else if(visible)summary.unexpectedHumans++;
 }
 return summary;
}
const allowed=s=>s.everyoneDenied&&s.botRequired&&['unexpectedHumans','unexpectedBots','otherGrants','eligibleDenied'].every(k=>s[k]===0);
async function body(response,limit){
 if(!response?.ok||response.status!==200){const n=response?.status;fail([401,403,404,429].includes(n)?'HTTP_'+n:'HTTP_OTHER');}
 const h=response.headers?.get('content-length');if(h!=null&&(!digits(h)||Number(h)>limit))fail('READBACK_UNVERIFIED');
 const reader=response.body?.getReader();if(!reader)fail('READBACK_UNVERIFIED');
 const chunks=[];let total=0;try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit)fail('READBACK_UNVERIFIED');chunks.push(Buffer.from(value));}}finally{try{await reader.cancel();}catch{}reader.releaseLock();}
 return Buffer.concat(chunks,total);
}
function client({token,transport=fetch}){
 if(typeof token!=='string'||token.length<20||token.length>1024||/[\r\n]/.test(token))fail('CONFIG');
 async function request(url,options,limit,retry){
  for(let n=0;n<3;n++){
   let response;try{response=await transport(url,{...options,redirect:'error',signal:AbortSignal.timeout(60000)});}catch{fail('TRANSPORT');}
   if(retry&&response?.status===429&&n<2){
    let seconds=Number(response.headers?.get('retry-after')??'1');if(!Number.isFinite(seconds)||seconds>10||seconds<0)fail('HTTP_429');
    try{await response.body?.cancel();}catch{}await new Promise(r=>setTimeout(r,Math.max(250,seconds*1000)));continue;
   }
   return body(response,limit);
  }fail('HTTP_429');
 }
 async function json(route,options={},retry=true){
  try{return JSON.parse((await request(API+route,{...options,headers:{Authorization:'Bot '+token}},12*1024*1024,retry)).toString('utf8'));}
  catch(e){if(SAFE.has(e.code))throw e;fail('READBACK_UNVERIFIED');}
 }
 return {get:route=>json(route,{method:'GET'}),async post(channelId,content,part){
  const form=new FormData();
  const payload={content,allowed_mentions:{parse:[]}};
  if(part){payload.attachments=[{id:0,filename:part.name}];form.append('files[0]',new Blob([part.bytes],{type:'application/octet-stream'}),part.name);}
  form.append('payload_json',JSON.stringify(payload));return json('/channels/'+channelId+'/messages',{method:'POST',body:form},false);
 },async download(a,channelId){
  // The original helper strictly validates CDN host, attachment/channel ID and URL.
  let url;try{url=attachmentURL(a,channelId);}catch{fail('READBACK_UNVERIFIED');}
  return request(url,{method:'GET',headers:{'Accept-Encoding':'identity'}},PART,true);
 }};
}
async function access(api,guildId,channelId,botId,log=false){
 const [guild,roles,members,channel]=await Promise.all([api.get('/guilds/'+guildId),api.get('/guilds/'+guildId+'/roles'),readCompleteGuildMembers(api.get,guildId),api.get('/channels/'+channelId)]);
 const s=inspectAccess({guild,roles,members,channel,botId,guildId,channelId});
 if(log)console.log('EVENT_BACKUP_DISCORD_ACCESS '+Object.entries(s).map(([k,v])=>k+'='+v).join(' '));
 if(!allowed(s))fail('ACCESS_BLOCKED');
 return s;
}
function decodedArchive(bytes,secret,runId){
 if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>MAX||!RUN.test(runId))fail('CONFIG');
 let data;try{data=openBackup(JSON.parse(bytes.toString('utf8')),secret);}catch{fail('ARCHIVE_UNVERIFIED');}
 const state=data.completeOriginalBytes===false?'PARTIAL':'COMPLETE';
 return {data,info:{runId,hash:sha(bytes),size:bytes.length,total:Math.ceil(bytes.length/PART),state}};
}
function archiveInfo(bytes,secret,runId){return decodedArchive(bytes,secret,runId).info;}
const base=i=>PREFIX+' run='+i.runId+' archive='+i.hash+' total='+i.total+' bytes='+i.size+' state='+i.state;
const manifest=i=>base(i)+' manifest=VERIFIED';
function partAt(bytes,i,n){
 const b=bytes.subarray((n-1)*PART,n*PART),hash=sha(b);
 return {bytes:b,name:'kings-event-backup-'+i.runId+'-part-'+String(n).padStart(3,'0')+'.bin',content:base(i)+' part='+n+' length='+b.length+' sha256='+hash};
}
function parse(content,runId){
 if(typeof content!=='string'||!content.startsWith(PREFIX+' run='+runId+' '))return null;
 const re=/^KINGS_EVENT_BACKUP_V1 run=([1-9]\d{5,19}) archive=([a-f0-9]{64}) total=([1-9]\d{0,2}) bytes=([1-9]\d{0,9}) state=(PARTIAL|COMPLETE) (?:manifest=(VERIFIED)|part=([1-9]\d{0,2}) length=([1-9]\d{0,8}) sha256=([a-f0-9]{64}))$/;
 const m=content.match(re);if(!m||m[1]!==runId)fail('HISTORY_CONFLICT');
 const i={runId,hash:m[2],total:Number(m[3]),size:Number(m[4]),state:m[5]},n=m[7]?Number(m[7]):null,length=m[8]?Number(m[8]):null;
 if(i.size>MAX||i.total!==Math.ceil(i.size/PART)||i.total>MAX_PARTS||
  (n!==null&&(n>i.total||length!==Math.min(PART,i.size-(n-1)*PART))))fail('HISTORY_CONFLICT');
 return {i,n,length,digest:m[9]||null};
}
function owned(m,botId,channelId){return isId(m?.id)&&m.channel_id===channelId&&m.author?.id===botId&&m.author.bot===true&&!m.webhook_id&&Array.isArray(m.attachments);}
async function scan(api,channelId,botId,runId){
 let before=null,info=null,seal=null;const parts=new Map(),seen=new Set();
 for(let page=0;page<50;page++){
  const list=await api.get('/channels/'+channelId+'/messages?limit=100'+(before?'&before='+before:''));
  if(!Array.isArray(list)||list.length>100)fail('HISTORY_INCOMPLETE');
  let oldest=null;
  for(const m of list){
   if(!isId(m?.id)||m.channel_id!==channelId||seen.has(m.id)||(before&&BigInt(m.id)>=BigInt(before)))fail('HISTORY_INCOMPLETE');
   seen.add(m.id);if(oldest===null||BigInt(m.id)<BigInt(oldest))oldest=m.id;
   const parsed=parse(m.content,runId);if(!parsed)continue;
   if(!owned(m,botId,channelId)||info&&base(info)!==base(parsed.i))fail('HISTORY_CONFLICT');
   info=parsed.i;if(parsed.n===null){if(seal||m.attachments.length)fail('HISTORY_CONFLICT');seal=m;}
   else{if(parts.has(parsed.n)||m.attachments.length!==1)fail('HISTORY_CONFLICT');parts.set(parsed.n,m);}
  }
  if(list.length<100)return {info,seal,parts};before=oldest;
 }fail('HISTORY_INCOMPLETE');
}
async function readMessage(api,m,botId,channelId,content){
 const stored=await api.get('/channels/'+channelId+'/messages/'+m.id);
 if(!owned(stored,botId,channelId)||stored.id!==m.id||stored.content!==content)fail('READBACK_UNVERIFIED');
 return stored;
}
async function readPart(api,m,botId,channelId,info,n){
 const p=parse(m.content,info.runId);
 if(!p||p.n!==n||base(p.i)!==base(info))fail('READBACK_UNVERIFIED');
 const stored=await readMessage(api,m,botId,channelId,m.content),a=stored.attachments[0];
 const filename='kings-event-backup-'+info.runId+'-part-'+String(n).padStart(3,'0')+'.bin';
 if(stored.attachments.length!==1||a?.filename!==filename||a.size!==p.length)fail('READBACK_UNVERIFIED');
 const bytes=await api.download(a,channelId);if(bytes.length!==p.length||sha(bytes)!==p.digest)fail('READBACK_UNVERIFIED');
 return bytes;
}
async function restore({api,guildId,channelId,botId,runId,secret,expected=null,requireManifest=true,onVerified=null}){
 if(onVerified!==null&&(typeof onVerified!=='function'||!requireManifest))fail('CONFIG');
 if(onVerified)await access(api,guildId,channelId,botId,true);
 const history=await scan(api,channelId,botId,runId),i=history.info;
 if(!i||history.parts.size!==i.total||(requireManifest&&!history.seal))fail('READBACK_UNVERIFIED');
 const chunks=[];for(let n=1;n<=i.total;n++)chunks.push(await readPart(api,history.parts.get(n),botId,channelId,i,n));
 const bytes=Buffer.concat(chunks);if(bytes.length!==i.size||sha(bytes)!==i.hash||expected&&!bytes.equals(expected))fail('READBACK_UNVERIFIED');
 const decoded=decodedArchive(bytes,secret,runId);
 if(base(decoded.info)!==base(i))fail('ARCHIVE_UNVERIFIED');
 if(history.seal){const m=await readMessage(api,history.seal,botId,channelId,manifest(i));if(m.attachments.length)fail('READBACK_UNVERIFIED');}
 await access(api,guildId,channelId,botId);
 // A private consumer only sees authenticated plaintext after manifest/ACL checks.
 if(onVerified)await onVerified(decoded.data);
 return {info:i,sealed:Boolean(history.seal)};
}
async function publish({api,guildId,channelId,botId,runId,bytes,secret}){
 const info=archiveInfo(bytes,secret,runId);
 await access(api,guildId,channelId,botId,true);
 const h=await scan(api,channelId,botId,runId);
 if(h.info&&base(h.info)!==base(info))fail('HISTORY_CONFLICT');
 if(h.seal)return {...(await restore({api,guildId,channelId,botId,runId,secret,expected:bytes})),sent:0};
 let sent=0;
 for(let n=1;n<=info.total;n++){
  const part=partAt(bytes,info,n),existing=h.parts.get(n);
  if(existing){if(existing.content!==part.content)fail('HISTORY_CONFLICT');const b=await readPart(api,existing,botId,channelId,info,n);if(!b.equals(part.bytes))fail('READBACK_UNVERIFIED');continue;}
  // Exact permission recheck before each POST. Never retry a POST with an ambiguous acknowledgement.
  await access(api,guildId,channelId,botId);
  const ack=await api.post(channelId,part.content,part);if(!owned(ack,botId,channelId)||ack.content!==part.content)fail('UPLOAD_UNVERIFIED');
  const b=await readPart(api,ack,botId,channelId,info,n);if(!b.equals(part.bytes))fail('READBACK_UNVERIFIED');sent++;
 }
 await restore({api,guildId,channelId,botId,runId,secret,expected:bytes,requireManifest:false});
 await access(api,guildId,channelId,botId);
 const ack=await api.post(channelId,manifest(info),null);if(!owned(ack,botId,channelId)||ack.content!==manifest(info))fail('UPLOAD_UNVERIFIED');
 return {...(await restore({api,guildId,channelId,botId,runId,secret,expected:bytes})),sent};
}
async function main(){
 const [mode,arg]=process.argv.slice(2),channelId=process.env.DISCORD_SYSTEM_BACKUP_CHANNEL_ID,guildId=process.env.DISCORD_GUILD_ID;
 const runId=mode==='verify'?arg:process.env.GITHUB_RUN_ID,secret=process.env.EVENT_LEADERSHIP_STATE_KEY;
 if(!['verify','publish'].includes(mode)||!isId(channelId)||!isId(guildId)||!RUN.test(runId)||typeof secret!=='string'||Buffer.byteLength(secret)<32)fail('CONFIG');
 const api=client({token:process.env.DISCORD_BOT_TOKEN}),bot=await api.get('/users/@me');
 if(!isId(bot?.id)||bot.bot!==true)fail('ACCESS_UNVERIFIED');
 const args={api,channelId,guildId,botId:bot.id,runId,secret};
 let result;if(mode==='publish'){
  if(!arg)fail('CONFIG');const stat=fs.lstatSync(arg);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX)fail('ARCHIVE_UNVERIFIED');
  result=await publish({...args,bytes:fs.readFileSync(arg)});
 }else{await access(api,guildId,channelId,bot.id,true);result=await restore(args);}
 console.log('EVENT_BACKUP_DISCORD_STORED_READBACK_VERIFIED state='+result.info.state+' parts='+result.info.total+' bytes='+result.info.size+' sent='+(result.sent??0));
 if(result.info.state==='PARTIAL'&&mode==='verify')process.exitCode=2;
}
if(require.main===module)main().catch(e=>{console.error('EVENT_BACKUP_DISCORD_UNVERIFIED reason='+(SAFE.has(e?.code)?e.code:'ARCHIVE_UNVERIFIED'));process.exitCode=1;});
module.exports={inspectAccess,allowed,client,publish,restore,archiveInfo,partAt,parse,scan};
