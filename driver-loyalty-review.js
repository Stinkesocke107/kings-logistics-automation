'use strict';
// A single private, advisory Loyalty review. Never write register records or
// roles, never persist or log individual plan rows, never delete messages.
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('./driver-register-completeness');
const {assertPrivateChannel,registerReaderLabel,managementRole,validateRegisterPage,MAX_MESSAGES}=require('./driver-loyalty-register');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {basePermissions,effectiveChannelPermissions}=require('./discord-permission-audit');
const {permissionBits}=require('./private-text-reader-permissions');
const TITLE='👑 Kings Loyalty Roles — Private Review';
const ID=/^[1-9]\d{16,19}$/;
const GALAXY='697498867754729482';
const ADMIN=1n<<3n,VIEW=1n<<10n,SEND=1n<<11n,EMBED=1n<<14n,HISTORY=1n<<16n;
const API='https://discord.com/api/v10';
const route='/channels/'+REGISTER_CHANNEL_ID+'/messages';
const channelRoute='/channels/'+REGISTER_CHANNEL_ID;
const guildRoute='/guilds/'+GUILD_ID;
const int=n=>Number.isSafeInteger(n)&&n>=0;

function buildReviewEmbed(plan,managed,now=new Date()){
  if(!Number.isFinite(now.getTime())||!Array.isArray(plan?.changes)||
     !int(plan.stats?.roleAdditions)||!int(plan.stats?.roleRemovals)||
     !int(plan.stats?.currentDrivers)||!int(plan.stats?.registeredKingsDates)||
     plan.stats.registeredKingsDates>plan.stats.currentDrivers||
     !Array.isArray(managed?.tiers)||!Array.isArray(managed.ids))
    throw Error('Invalid Loyalty review plan.');
  // Use only canonical cosmetic role labels, never arbitrary member-provided text.
  const roleNames=new Map([[String(managed.umbrella?.id),'Driver Loyalty'],
    ...managed.tiers.map(t=>[String(t.role?.id),t.label])]);
  if(roleNames.size!==managed.ids.length||new Set(managed.ids).size!==managed.ids.length||roleNames.has(String(managed.driver?.id))||
     managed.ids.some(id=>!ID.test(id)||!roleNames.has(id))||
     [...roleNames.values()].some(label=>typeof label!=='string'||!/^Driver Loyalty$|^\d+ (?:Month|Months|Year|Years) with Kings$/.test(label)))
    throw Error('Invalid managed Loyalty roles for review.');
  const seen=new Set(),rows=[];
  let additions=0,removals=0;
  for(const change of plan.changes){
    const {userId,add,remove,isDriver}=change||{};
    if(!ID.test(userId)||seen.has(userId)||typeof isDriver!=='boolean'||
       !Array.isArray(add)||!Array.isArray(remove)||(!add.length&&!remove.length)||
       (!isDriver&&add.length)||new Set([...add,...remove]).size!==add.length+remove.length||
       [...add,...remove].some(id=>!roleNames.has(id)))
      throw Error('Invalid individual Loyalty change; review not published.');
    seen.add(userId);
    additions+=add.length;removals+=remove.length;
    const label=ids=>ids.map(id=>roleNames.get(id)).join(', ');
    rows.push({userId,text:'**<@'+userId+'>**'+(isDriver?'':' · not a current Driver')+
      (add.length?'\n+ '+label(add):'')+(remove.length?'\n− '+label(remove):'')});
  }
  if(additions!==plan.stats.roleAdditions||removals!==plan.stats.roleRemovals)
    throw Error('Loyalty review totals do not match complete plan.');
  const chunks=[];let chunk='';
  for(const row of rows.sort((a,b)=>a.userId.localeCompare(b.userId))){
    if(row.text.length>1024)throw Error('Loyalty review row exceeds message budget.');
    if(chunk&&chunk.length+2+row.text.length>1024){chunks.push(chunk);chunk='';}
    chunk+=(chunk?'\n\n':'')+row.text;
  }
  if(chunk)chunks.push(chunk);
  const fields=(chunks.length?chunks:['No planned role changes.']).map((value,i)=>({
    name:chunks.length>1?'Planned changes — '+(i+1)+'/'+chunks.length:'Planned changes',value,inline:false
  }));
  const description='Checked: '+now.toISOString()+'\nCurrent Drivers registered: **'+plan.stats.registeredKingsDates+'/'+plan.stats.currentDrivers+
    '**\nChanges: **'+additions+' additions / '+removals+' removals** · **'+rows.length+
    ' members**\n'+(Number.isSafeInteger(plan.stats.returnStartReview)?'Verified return starts: **'+plan.stats.verifiedReturnStarts+'** · Return cases held: **'+plan.stats.returnStartReview+'**\n':'')+(plan.reviewRequired?'**Manual review required — removal safety limit reached.**\n':'')+
    'Advisory only. No roles or register records were changed. Recheck the plan before any separate manual authorization.';
  const footer={text:'Kings Logistics • Private Loyalty review'};
  const size=TITLE.length+description.length+footer.text.length+fields.reduce((n,f)=>n+f.name.length+f.value.length,0);
  // One fixed message only. Never truncate or silently publish incomplete rows.
  if(fields.length>25||size>6000)throw Error('Loyalty plan exceeds one complete private message; manual review required.');
  return {title:TITLE,color:0x182DFF,description,fields,footer};
}

function verifyReviewDestination({channel,roles,members,bot,ownerId}){
  if(channel?.id!==REGISTER_CHANNEL_ID||channel.guild_id!==GUILD_ID||
     !Array.isArray(channel.permission_overwrites)||!ID.test(bot?.id)||bot.bot!==true||
     !ID.test(ownerId)||!Array.isArray(roles)||!Array.isArray(members))
    throw Error('Loyalty review destination identity unverified.');
  const byId=new Map(),byMember=new Map();
  for(const role of roles){
    if(!ID.test(role?.id)||byId.has(role.id)||typeof role.name!=='string')
      throw Error('Loyalty review role metadata invalid.');
    permissionBits(role.permissions,'Loyalty review');
    byId.set(role.id,role);
  }
  if(!byId.has(GUILD_ID)||(permissionBits(byId.get(GUILD_ID).permissions,'Loyalty review')&ADMIN))
    throw Error('Loyalty review everyone Administrator protection unverified.');
  for(const member of members){
    const id=member?.user?.id;
    if(!ID.test(id)||byMember.has(id)||!Array.isArray(member.roles)||
       new Set(member.roles).size!==member.roles.length||member.roles.some(r=>!byId.has(r)))
      throw Error('Loyalty review member permission source incomplete.');
    byMember.set(id,member);
  }
  if(!byMember.has(ownerId)||!byMember.has(bot.id))
    throw Error('Loyalty review owner or bot absent from complete roster.');
  const seen=new Set();
  for(const o of channel.permission_overwrites){
    const type=Number(o.type),key=type+':'+o.id;
    if(!ID.test(o.id)||![0,1].includes(type)||seen.has(key)||(type===0&&!byId.has(o.id)))
      throw Error('Loyalty review overwrite metadata unverified.');
    seen.add(key);
    if(permissionBits(o.allow,'Loyalty review')&permissionBits(o.deny,'Loyalty review'))
      throw Error('Loyalty review overlapping overwrites.');
  }
  // Existing register authority and the explicit read-only HR role rule remain.
  assertPrivateChannel(channel,GUILD_ID,roles,members,ownerId,bot.id);
  let ready=false;
  for(const member of members){
    const id=member.user.id,base=basePermissions(GUILD_ID,member.roles,roles);
    const effective=effectiveChannelPermissions(channel,GUILD_ID,id,member.roles,base);
    const isAdmin=Boolean(base&ADMIN);
    if(id===bot.id){
      ready=member.user.bot===true&&(isAdmin||(effective&(VIEW|SEND|EMBED|HISTORY))===(VIEW|SEND|EMBED|HISTORY));
      continue;
    }
    if(id===ownerId&&member.user.bot!==true)continue;
    if(id===GALAXY&&member.user.bot===true)continue;
    // Explicit, approved technical and CEO exceptions only; an unexpected
    // administrator bypass must not see the new review.
    if(isAdmin)throw Error('Loyalty review blocked by unapproved effective Administrator.');
    if(!(effective&VIEW))continue;
    if(member.user.bot===true||!member.roles.some(role=>managementRole(byId.get(role))||registerReaderLabel(byId.get(role))))
      throw Error('Loyalty review blocked by unapproved effective channel viewer.');
  }
  if(!ready)throw Error('Loyalty review bot view/send/embed/history permissions unverified.');
  return true;
}
function hasMarker(message){return Array.isArray(message?.embeds)&&message.embeds.some(e=>e?.title===TITLE);}
function ownedReview(message,botId){
  return ID.test(message?.id)&&message?.author?.id===botId&&message.author.bot===true&&
    message.channel_id===REGISTER_CHANNEL_ID&&!message.webhook_id&&message.type===0&&
    message.content===''&&Array.isArray(message.attachments)&&!message.attachments.length&&
    message.embeds?.length===1&&message.embeds[0].title===TITLE;
}
function exactEmbed(actual,wanted){
  return actual?.title===wanted.title&&actual.color===wanted.color&&
    actual.description===wanted.description&&actual.footer?.text===wanted.footer.text&&
    actual.fields?.length===wanted.fields.length&&wanted.fields.every((field,i)=>
      actual.fields[i]?.name===field.name&&actual.fields[i]?.value===field.value&&Boolean(actual.fields[i]?.inline)===false);
}
async function publishPrivateLoyaltyReview({token,plan,managed,now=new Date(),transport=fetch}={}){
  if(!token)throw Error('Loyalty review credentials unavailable.');
  const embed=buildReviewEmbed(plan,managed,now);
  const request=async(p,method='GET',body)=>{
    const oneMessage=p.startsWith(route+'/')&&ID.test(p.split('/').at(-1));
    const read=p==='/users/@me'||p===guildRoute||p===guildRoute+'/roles'||
      p.startsWith(guildRoute+'/members?')||p===channelRoute||p.startsWith(route+'?')||oneMessage;
    if(!(method==='GET'&&read)&&!(method==='POST'&&p===route)&&!(method==='PATCH'&&oneMessage))
      throw Error('Loyalty review request outside authorized scope.');
    const reply=await transport(API+p,{method,headers:{Authorization:'Bot '+token,
      'Content-Type':'application/json','User-Agent':'Kings Private Loyalty Review/1.0'},
      body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!reply?.ok)throw Error('Private Loyalty review Discord HTTP '+reply?.status+' ('+method+').');
    try{return await reply.json();}catch{throw Error('Invalid private Loyalty review Discord response.');}
  };
  const bot=await request('/users/@me');
  const snapshot=async()=>{
    const [channel,roles,members,guild]=await Promise.all([
      request(channelRoute),request(guildRoute+'/roles'),readCompleteGuildMembers(request,GUILD_ID),request(guildRoute)]);
    verifyReviewDestination({channel,roles,members,bot,ownerId:guild?.owner_id});
  };
  await snapshot();
  const matches=[];let before='',count=0,complete=false;
  for(let page=0;page<MAX_MESSAGES/100;page++){
    const q=new URLSearchParams({limit:'100'});if(before)q.set('before',before);
    const batch=await request(route+'?'+q);before=validateRegisterPage(batch,before);
    count+=batch.length;
    for(const message of batch)if(hasMarker(message))matches.push(message);
    if(batch.length<100){complete=true;break;}
  }
  if(!complete||matches.length>1||matches.some(m=>!ownedReview(m,bot.id)))
    throw Error('Private Loyalty review history or unique bot-message ownership unverified.');
  const target=matches[0];
  if(!target&&count>=MAX_MESSAGES-1)throw Error('Private register capacity exhausted; no review message created.');
  // Recheck the live permission boundary after history discovery, before any write.
  await snapshot();
  if(target){
    const current=await request(route+'/'+target.id);
    if(!ownedReview(current,bot.id)||current.id!==target.id)throw Error('Private Loyalty review message changed; no edit.');
  }
  const body={content:'',embeds:[embed],allowed_mentions:{parse:[]}};
  const written=await request(target?route+'/'+target.id:route,target?'PATCH':'POST',body);
  if(!ID.test(written?.id)||(target&&written.id!==target.id))throw Error('Loyalty review write unconfirmed.');
  const stored=await request(route+'/'+written.id);
  if(stored?.id!==written.id||!ownedReview(stored,bot.id)||!exactEmbed(stored.embeds[0],embed))
    throw Error('Private Loyalty review stored message did not match complete plan.');
  return {deliveryVerified:true,action:target?'updated':'created'};
}
module.exports={TITLE,buildReviewEmbed,verifyReviewDestination,publishPrivateLoyaltyReview};
