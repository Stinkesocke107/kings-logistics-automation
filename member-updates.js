'use strict';
// Single public membership publisher; existing Driver and Staff workflows
// continue to own their independent protected statistics and histories.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {readCompleteGuildMembers}=require('./kings-discord-member-pagination');
const {resolveDriverMembershipRoles}=require('./driver-welcome-register-review');
const {resolveStaffHierarchyRoles,staffRoleDetails,departmentsOf,normalizeRole,internalStaffRoleDetails}=require('./kings-staff-role-source');
const {readPublicationWindow}=require('./driver-publication-proof');
const {basePermissions,effectiveChannelPermissions,PERMISSIONS}=require('./discord-permission-audit');
const GUILD='1114967437788577792', CHANNEL='1494095653096128604', STAFF_ROLE_ID='1527770553409077359';
const FILE=path.join(__dirname,'data','member-updates.json');
const ID=/^[1-9]\d{16,19}$/;
const LOGO='https://cdn.discordapp.com/emojis/1545254529648431124.png';
const WAIT=30000;
const SCHEMA='discord-member-updates-v1';
const RECEIPT_LIMIT=256;
const REF=/^[a-f0-9]{32}$/;
const DIGEST=/^[a-f0-9]{64}$/;
const empty=()=>({driver:false,staff:false,rank:null,details:[]});
const sorted=xs=>[...xs].sort();
function snapshot(roles,members){
  const {driverRole}=resolveDriverMembershipRoles(roles);
  const {selected,active}=resolveStaffHierarchyRoles(members,roles);
  const staffRole=selected.find(r=>r.label==='Staff');
  if(staffRole?.id!==STAFF_ROLE_ID)throw Error('Authoritative Staff main role unverified.');
  const roleById=new Map(roles.map(r=>[String(r.id),r]));
  if(members.some(m=>m.roles.some(id=>!roleById.has(String(id)))))throw Error('Incomplete role assignment source.');
  const rows=new Map(),assignments=new Map(),avatars=new Map();
  for(const person of active){
    const id=String(person.user.id),assigned=new Set(person.roles.map(String));
    assignments.set(id,assigned);
    const driver=assigned.has(String(driverRole.id)),staff=assigned.has(staffRole.id);
    if(!driver&&!staff)continue;
    const rank=staff?selected.find(r=>assigned.has(r.id)):null;
    const details=staff?staffRoleDetails([...assigned].map(id=>roleById.get(id))):[];
    const avatar=person.user.avatar;
    const hash=typeof avatar==='string'&&/^(a_)?[a-f0-9]{32}$/.test(avatar)?avatar:null;
    avatars.set(id,hash?'https://cdn.discordapp.com/avatars/'+id+'/'+hash+'.png?size=128':
      'https://cdn.discordapp.com/embed/avatars/'+Number((BigInt(id)>>22n)%6n)+'.png');
    rows.set(id,{driver,staff,rank:rank?{id:rank.id,level:selected.length-selected.indexOf(rank)}:null,details,avatar:avatars.get(id)});
  }
  return {rows,assignments,avatars,roles:roleById,signature:JSON.stringify([String(driverRole.id),...selected.map(r=>r.id)]),driverId:String(driverRole.id)};
}
const pos=r=>r.details.filter(x=>x.kind==='position');
const ids=rows=>sorted(rows.map(r=>r.id));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sig=r=>JSON.stringify([r.driver,r.staff,r.rank?.id||null,ids(r.details)]);
function classify(before,after,assigned=new Set()){
  const normalize=r=>r?{...r,details:internalStaffRoleDetails(r.details)}:empty();
  const b=normalize(before),a=normalize(after);
  if(!b.driver&&!a.driver&&!b.staff&&!a.staff)return null;
  const driverGain=!b.driver&&a.driver,staffGain=!b.staff&&a.staff;
  const driverLoss=b.driver&&!a.driver,staffLoss=b.staff&&!a.staff;
  if(staffGain&&!pos(a).length)return {defer:true};
  if(driverLoss&&staffLoss)return {type:'combined-left',b,a};
  if(driverLoss||staffLoss||driverGain||staffGain){
    if(driverLoss&&staffGain||staffLoss&&driverGain)return {type:'membership-change',b,a};
    if(driverLoss)return {type:'driver-left',b,a};
    if(staffLoss)return {type:'staff-left',b,a};
    if(driverGain&&staffGain)return {type:'combined-welcome',b,a};
    if(staffGain)return {type:'staff-welcome',b,a};
    return {type:'driver-welcome',b,a};
  }
  if(!a.staff)return null;
  const oldIds=ids(b.details),newIds=ids(a.details);
  const removed=b.details.filter(x=>!newIds.includes(x.id));
  const added=a.details.filter(x=>!oldIds.includes(x.id));
  // A role still assigned under a renamed/unclassified label is not a
  // personnel change; an equivalent replacement is also a review case.
  const meanings=rows=>sorted(rows.map(x=>normalizeRole(x.label)+'|'+x.department+'|'+x.kind));
  if(removed.some(x=>assigned.has(x.id))||
     (removed.length&&added.length&&same(meanings(removed),meanings(added))))return null;
  if((a.rank?.level||0)>(b.rank?.level||0))return {type:'promotion',b,a};
  if((a.rank?.level||0)<(b.rank?.level||0))return {type:'position',b,a};
  if(same(oldIds,newIds))return null;
  const oldPos=ids(pos(b)),newPos=ids(pos(a));
  if(newPos.some(id=>!oldPos.includes(id))&&oldPos.every(id=>newPos.includes(id))&&oldPos.length)return {type:'additional',b,a};
  if(oldPos.some(id=>!newPos.includes(id))&&newPos.every(id=>oldPos.includes(id)))return {type:'position',b,a};
  if(!same(departmentsOf(b.details),departmentsOf(a.details)))return {type:'department',b,a};
  return {type:'position',b,a};
}
function plans(state,first,second){
  if(first.signature!==state.signature||second.signature!==state.signature)throw Error('Membership authority roles changed; review required.');
  const previous=new Map(state.rows),next=new Map(previous),events=[];
  let deferred=0;
  for(const id of new Set([...previous.keys(),...first.rows.keys(),...second.rows.keys()])){
    const b=previous.get(id)||empty(),f=first.rows.get(id)||empty(),a=second.rows.get(id)||empty();
    if(sig(f)!==sig(a)||!same(f.details,a.details)){deferred++;continue;}
    const change=classify(b,a,second.assignments.get(id));
    if(change?.defer){deferred++;continue;}
    if(change)events.push({id,...change,avatar:second.avatars.get(id)||b.avatar||'https://cdn.discordapp.com/embed/avatars/'+Number((BigInt(id)>>22n)%6n)+'.png'});
    if(a.driver||a.staff)next.set(id,a);else next.delete(id);
  }
  return {events,next:[...next.entries()].sort((a,b)=>a[0].localeCompare(b[0])),deferred};
}
const titles={
  'driver-welcome':'Welcome to Kings Logistics!', 'staff-welcome':'Welcome to the Staff Team!',
  'combined-welcome':'Welcome to Kings Logistics!', promotion:'Staff Promotion',
  position:'Staff Position Update', department:'Staff Department Update', additional:'Additional Staff Position',
  'staff-left':'Staff Team Departure','driver-left':'Driver Departure',
  'combined-left':'Kings Logistics Departure','membership-change':'Member Position Update'
};
function roleMention(id){if(!ID.test(id))throw Error('Invalid role reference.');return '<@&'+id+'>';}
function positions(r,includeRank=false){
  const list=pos(r).map(x=>roleMention(x.id));
  if(r.rank&&(includeRank||!list.length))list.push(roleMention(r.rank.id));
  return list;
}
function departments(r){
  return departmentsOf(r.details).map(label=>{
    const roles=r.details.filter(x=>x.kind==='department'&&x.department===label);
    return roles.length?roles.map(x=>roleMention(x.id)).join(' / '):label;
  });
}
function payload(event,driverId,reference,at){
  const {id,type,b,a}=event;
  if(!ID.test(id)||!titles[type])throw Error('Invalid member event.');
  const mention='<@'+id+'>', driver=roleMention(driverId),fields=[];
  const field=(name,values)=>{if(values.length)fields.push({name,value:values.join('\n'),inline:false});};
  let description;
  switch(type){
    case 'driver-welcome':
      description='Welcome '+mention+' to the Kings Logistics family! We wish you safe travels and a great time with us!';
      field('New role',[driver]);if(b.staff&&a.staff&&(!same(ids(b.details),ids(a.details))||b.rank?.id!==a.rank?.id)){field('Previous position',positions(b,true));field('New position',positions(a,true));}break;
    case 'staff-welcome': case 'combined-welcome':
      description='Congratulations '+mention+' on joining the Kings Logistics Staff Team! We wish you every success in your new position!';
      if(type==='combined-welcome')field('New role',[driver]);
      field('Department',departments(a));field('Position',positions(a));break;
    case 'promotion': case 'position': case 'department': case 'additional':
      description=type==='promotion'?'Congratulations '+mention+' on your promotion within Kings Logistics!':
        type==='additional'?'Congratulations '+mention+' on taking on an additional position within Kings Logistics!':
        mention+' has an updated position within the Kings Logistics Staff Team.';
      if(type==='department'){field('Previous department',departments(b));field('New department',departments(a));}
      field('Previous position',positions(b,b.rank?.id!==a.rank?.id));
      if(type==='additional')field('Additional position',pos(a).filter(x=>!ids(pos(b)).includes(x.id)).map(x=>roleMention(x.id)));
      else field('New position',positions(a,b.rank?.id!==a.rank?.id));break;
    case 'staff-left':
      description=mention+' is no longer part of the Kings Logistics Staff Team.';field('Previous position',positions(b));break;
    case 'driver-left':
      description=mention+' is no longer a Driver at Kings Logistics.';field('Previous role',[driver]);
      if(b.staff&&a.staff&&(!same(ids(b.details),ids(a.details))||b.rank?.id!==a.rank?.id)){field('Previous position',positions(b,true));field('New position',positions(a,true));}break;
    case 'combined-left':
      description=mention+' is no longer part of Kings Logistics as a Driver or Staff member.';
      field('Previous roles',[driver,...positions(b)]);break;
    case 'membership-change':
      description=mention+' has an updated membership within Kings Logistics.';
      field('Previous roles',[...(b.driver?[driver]:[]),...positions(b)]);
      field('New roles',[...(a.driver?[driver]:[]),...positions(a)]);break;
  }
  if(fields.some(f=>f.value.length>1024)||fields.length>25)throw Error('Member event exceeds Discord field limits.');
  return {content:mention,allowed_mentions:{parse:[],users:[id],roles:[]},
    nonce:reference.slice(0,24),enforce_nonce:true,
    embeds:[{author:{name:'Kings Logistics • Member Updates',icon_url:LOGO},
      title:titles[type],description,color:0x182DFF,fields,
      thumbnail:{url:event.avatar},footer:{text:'Kings Logistics • '+titles[type]+' • Ref '+reference},timestamp:at}]};
}
function reference(key,baseline,event){
  return crypto.createHmac('sha256',key).update(JSON.stringify([SCHEMA,baseline,event.id,event.type,sig(event.b),sig(event.a)])).digest('hex').slice(0,32);
}
// A receipt contains no member/role ID, names or message body. The encrypted
// journal binds the exact initial GET readback to a keyed content digest.
function receiptDigest(key,message){
  const e=message?.embeds?.[0];
  if(!ID.test(String(message?.id))||String(message.channel_id)!==CHANNEL||
    !ID.test(String(message.author?.id))||typeof message.content!=='string'||
    message.mention_everyone!==false||!Array.isArray(message.mention_roles)||message.mention_roles.length||
    !Array.isArray(message.mentions)||message.mentions.some(m=>!ID.test(String(m?.id)))||
    message.mentions.length>1||message.embeds?.length!==1||typeof e?.title!=='string'||
    typeof e.description!=='string'||!Number.isInteger(e.color)||typeof e.footer?.text!=='string'||
    typeof e.author?.name!=='string'||typeof e.thumbnail?.url!=='string'||
    !Array.isArray(e.fields||[])||(e.fields||[]).some(f=>typeof f?.name!=='string'||typeof f.value!=='string'))
    throw Error('Member receipt content unverified.');
  return crypto.createHmac('sha256',key).update(JSON.stringify([
    'member-update-receipt-v1',message.id,message.channel_id,message.author.id,message.content,
    message.mention_everyone,sorted(message.mention_roles),sorted(message.mentions.map(m=>m.id)),
    e.title,e.description,e.color,e.footer.text,e.footer.icon_url??null,
    e.author.name,e.author.icon_url??null,e.thumbnail.url,e.image?.url??null,
    e.url??null,e.timestamp?(new Date(e.timestamp).toISOString()):null,
    (e.fields||[]).map(f=>[f.name,f.value,!!f.inline])
  ])).digest('hex');
}
function receiptsOf(state){
  // Legacy encrypted journals predate receipts; absence is not retrospective proof.
  const receipts=Object.hasOwn(state,'publicationReceipts')?state.publicationReceipts:[];
  if(!Array.isArray(receipts)||receipts.length>RECEIPT_LIMIT)throw Error('Member receipt journal invalid.');
  const references=new Set(),messages=new Set(),keys=['botId','channelId','digest','eventType','messageId','reference','verifiedAt'];
  for(const r of receipts){
    if(!r||!same(sorted(Object.keys(r)),keys)||typeof r.reference!=='string'||!REF.test(r.reference)||
      typeof r.eventType!=='string'||!Object.hasOwn(titles,r.eventType)||typeof r.messageId!=='string'||!ID.test(r.messageId)||
      typeof r.botId!=='string'||!ID.test(r.botId)||r.channelId!==CHANNEL||typeof r.digest!=='string'||!DIGEST.test(r.digest)||
      typeof r.verifiedAt!=='string'||!Number.isFinite(Date.parse(r.verifiedAt))||
      new Date(r.verifiedAt).toISOString()!==r.verifiedAt||Date.parse(r.verifiedAt)>Date.parse(state.updatedAt)||
      references.has(r.reference)||messages.has(r.messageId))
      throw Error('Member receipt journal invalid.');
    references.add(r.reference);messages.add(r.messageId);
  }
  return receipts;
}
async function auditMemberReceipts({get,key,state}){
  encryptionKey(key);
  const receipts=receiptsOf(state);
  if(!receipts.length)return {status:'NO_RECEIPTS',retained:0,verified:0,unverified:0};
  const [channel,bot]=await Promise.all([get('/channels/'+CHANNEL),get('/users/@me')]);
  if(String(channel?.id)!==CHANNEL||String(channel.guild_id)!==GUILD||Number(channel.type)!==0||
    normalizeRole(channel.name)!=='member updates'||bot?.bot!==true||!ID.test(String(bot.id)))
    throw Error('Member receipt destination unverified.');
  let verified=0;
  for(const r of receipts){
    try{
      if(r.botId!==String(bot.id))continue;
      const m=await get('/channels/'+CHANNEL+'/messages/'+r.messageId);
      if(String(m?.id)===r.messageId&&String(m?.author?.id)===r.botId&&
        m?.embeds?.[0]?.footer?.text==='Kings Logistics • '+titles[r.eventType]+' • Ref '+r.reference&&
        m.embeds[0].title===titles[r.eventType]&&receiptDigest(key,m)===r.digest)verified++;
    }catch{ /* Missing or modified source stays unverified; never repost. */ }
  }
  return {status:verified===receipts.length?'VERIFIED_RETAINED_RECEIPTS':'UNVERIFIED_RECEIPTS',
    retained:receipts.length,verified,unverified:receipts.length-verified};
}
function assertDestination(channel,bot,roles,members){
  if(String(channel?.id)!==CHANNEL||String(channel.guild_id)!==GUILD||Number(channel.type)!==0||
    normalizeRole(channel.name)!=='member updates'||!Array.isArray(channel.permission_overwrites)||!ID.test(String(bot?.id))||bot.bot!==true)
    throw Error('Member Updates destination unverified.');
  const botMember=members.find(m=>m.user.id===bot.id&&m.user.bot===true);
  if(!botMember||!roles.some(r=>r.id===GUILD)||roles.some(r=>typeof r.permissions!=='string'||!/^\d+$/.test(r.permissions))||
     channel.permission_overwrites.some(o=>!/^\d+$/.test(o.allow)||!/^\d+$/.test(o.deny)))
    throw Error('Member Updates permission source incomplete.');
  const perms=effectiveChannelPermissions(channel,GUILD,bot.id,botMember.roles,basePermissions(GUILD,botMember.roles,roles));
  const required=PERMISSIONS.VIEW_CHANNEL|PERMISSIONS.SEND_MESSAGES|PERMISSIONS.EMBED_LINKS|PERMISSIONS.READ_MESSAGE_HISTORY;
  if(!(perms&PERMISSIONS.ADMINISTRATOR)&&(perms&required)!==required)throw Error('Member Updates bot permissions incomplete.');
}
function matches(message,expected,botId){
  const a=message?.embeds?.[0],b=expected.embeds[0];
  return ID.test(String(message?.id))&&String(message?.channel_id)===CHANNEL&&String(message?.author?.id)===botId&&
    message.content===expected.content&&message.mention_everyone===false&&Array.isArray(message.mention_roles)&&message.mention_roles.length===0&&
    Array.isArray(message.mentions)&&message.mentions.every(m=>m.id===expected.allowed_mentions.users[0])&&message.mentions.length<=1&&
    message.embeds.length===1&&a.title===b.title&&a.description===b.description&&a.color===b.color&&a.footer?.text===b.footer.text&&
    a.author?.name===b.author.name&&typeof a.thumbnail?.url==='string'&&
    same((a.fields||[]).map(({name,value,inline})=>({name,value,inline:!!inline})),b.fields);
}
// Shared production/test send-and-readback path. The test uses a distinctly
// marked synthetic bot example without notifications and never touches membership state.
async function deliverMemberPayload(get,post,body,botId,history,receiptKey=null){
  const ref=/ • Ref ([a-f0-9]{32})$/.exec(body.embeds[0].footer.text)?.[1];
  if(!ref)throw Error('Missing Member Updates delivery reference.');
  const prior=history.filter(m=>String(m.author?.id)===botId&&m.embeds?.some(e=>e.footer?.text?.endsWith(' • Ref '+ref)));
  if(prior.length>1||prior.some(m=>!matches(m,body,botId)))throw Error('Member delivery reference ambiguous.');
  const sent=prior[0]||await post('/channels/'+CHANNEL+'/messages',body);
  if(!matches(sent,body,botId))throw Error('Member send acknowledgement unverified.');
  const observed=await get('/channels/'+CHANNEL+'/messages/'+sent.id);
  if(observed.id!==sent.id||!matches(observed,body,botId))throw Error('Member delivery readback unverified.');
  return {messageId:sent.id,recovered:prior.length===1,...(receiptKey?{digest:receiptDigest(receiptKey,observed)}:{})};
}
async function publish(get,post,events,key,baseline,driverId,botId,at,now){
  if(!events.length)return [];
  const history=await readPublicationWindow(get,CHANNEL,baseline,Date.now(),{allowEmpty:true});
  const receipts=[];
  for(const event of events){
    const ref=reference(key,baseline,event),body=payload(event,driverId,ref,at);
    if(history.some(m=>String(m.author?.id)===botId&&m.content===body.content&&
      m.embeds?.some(e=>e.author?.name==='Kings Logistics • Member Updates'&&!e.footer?.text?.endsWith(' • Ref '+ref))))
      throw Error('A different member event is already delivered in the uncommitted window; review required.');
    const delivery=await deliverMemberPayload(get,post,body,botId,history,key);
    receipts.push({reference:ref,eventType:event.type,messageId:delivery.messageId,
      channelId:CHANNEL,botId,digest:delivery.digest,verifiedAt:now()});
  }
  return receipts;
}
function encryptionKey(key){if(typeof key!=='string'||key.length<32)throw Error('Missing encryption key.');return crypto.createHash('sha256').update(SCHEMA+'\0'+key).digest();}
function encrypt(state,key){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',encryptionKey(key),iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(state),'utf8'),cipher.final()]);
  return {version:1,encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),authTag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
}
function decrypt(container,key){
  if(container?.version!==1||container.encrypted!==true||container.algorithm!=='aes-256-gcm')throw Error('Invalid encrypted member journal.');
  const decipher=crypto.createDecipheriv('aes-256-gcm',encryptionKey(key),Buffer.from(container.iv,'base64'));
  decipher.setAuthTag(Buffer.from(container.authTag,'base64'));
  const state=JSON.parse(Buffer.concat([decipher.update(Buffer.from(container.ciphertext,'base64')),decipher.final()]).toString('utf8'));
  if(state?.schema!==SCHEMA||!Number.isFinite(Date.parse(state.updatedAt))||Date.parse(state.updatedAt)>Date.now()||
     typeof state.signature!=='string'||!Array.isArray(state.rows)||new Set(state.rows.map(r=>r[0])).size!==state.rows.length||
     state.rows.some(([id,r])=>!ID.test(id)||typeof r?.driver!=='boolean'||typeof r?.staff!=='boolean'||(!r.driver&&!r.staff)||
       (r.staff?(!ID.test(r.rank?.id)||!Number.isInteger(r.rank.level)):r.rank!==null)||
       (r.avatar!==undefined&&!/^https:\/\/cdn\.discordapp\.com\/(avatars\/[1-9]\d{16,19}\/(a_)?[a-f0-9]{32}\.png\?size=128|embed\/avatars\/[0-5]\.png)$/.test(r.avatar))||
       !Array.isArray(r.details)||r.details.some(x=>!ID.test(x.id)||!['department','position'].includes(x.kind)||typeof x.label!=='string'||typeof x.department!=='string')))
    throw Error('Member journal schema invalid.');
  receiptsOf(state);
  return state;
}
async function sync({get,post,key,load,save,wait=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>new Date().toISOString()}){
  encryptionKey(key);
  const take=async()=>{
    const [roles,members,channel,bot]=await Promise.all([get('/guilds/'+GUILD+'/roles'),readCompleteGuildMembers(get,GUILD),get('/channels/'+CHANNEL),get('/users/@me')]);
    assertDestination(channel,bot,roles,members);
    return {...snapshot(roles,members),botId:bot.id};
  };
  const state=load(),first=await take();
  if(!state){
    // Migration never replays old public Staff/Driver posts.
    save({schema:SCHEMA,signature:first.signature,updatedAt:now(),rows:[...first.rows],publicationReceipts:[]});
    return {baseline:true,events:0,deferred:0};
  }
  if(state.signature!==first.signature)throw Error('Membership authority roles changed; review required.');
  const previousReceipts=receiptsOf(state);
  const previous=new Map(state.rows);
  const changed=[...new Set([...previous.keys(),...first.rows.keys()])].some(id=>sig(previous.get(id)||empty())!==sig(first.rows.get(id)||empty()));
  let second=first;
  if(changed){await wait(WAIT);second=await take();}
  if(first.botId!==second.botId)throw Error('Member publisher identity changed.');
  const result=plans(state,first,second);
  const at=now();
  const receipts=await publish(get,post,result.events,key,state.updatedAt,second.driverId,second.botId,at,now);
  const next={schema:SCHEMA,signature:second.signature,updatedAt:now(),rows:result.next,
    publicationReceipts:[...previousReceipts,...receipts].slice(-RECEIPT_LIMIT)};
  receiptsOf(next);
  save(next);
  return {baseline:false,events:receipts.length,deferred:result.deferred};
}
// Explicit, opt-in test only. Use existing live roles for display but the
// bot itself as the example identity. Never change roles, read/write the
// member journal, or announce a real driver/staff transition.
async function testDelivery({get,post,key,testId,baseline,now=()=>new Date().toISOString()}){
  encryptionKey(key);
  if(typeof testId!=='string'||! /^(?:[a-f0-9]{40}|[1-9]\d{4,24})$/.test(testId)||
     !Number.isFinite(Date.parse(baseline))||Date.parse(baseline)>Date.now())
    throw Error('Explicit Member Updates test identity/time missing.');
  const [roles,members,channel,bot]=await Promise.all([
    get('/guilds/'+GUILD+'/roles'),readCompleteGuildMembers(get,GUILD),get('/channels/'+CHANNEL),get('/users/@me')
  ]);
  assertDestination(channel,bot,roles,members);
  const {driverRole}=resolveDriverMembershipRoles(roles);
  const {selected}=resolveStaffHierarchyRoles(members,roles);
  const staff=selected.find(r=>r.label==='Staff'),lead=selected.find(r=>r.label==='Team Lead');
  if(staff?.id!==STAFF_ROLE_ID||!lead)throw Error('Test role display source unverified.');
  const avatar=typeof bot.avatar==='string'&&/^(a_)?[a-f0-9]{32}$/.test(bot.avatar)?
    'https://cdn.discordapp.com/avatars/'+bot.id+'/'+bot.avatar+'.png?size=128':
    'https://cdn.discordapp.com/embed/avatars/'+Number((BigInt(bot.id)>>22n)%6n)+'.png';
  const event={id:bot.id,type:'promotion',b:{driver:false,staff:true,rank:{id:staff.id,level:1},details:[]},
    a:{driver:false,staff:true,rank:{id:lead.id,level:2},details:[]},avatar};
  const ref=crypto.createHmac('sha256',key).update(JSON.stringify(['member-update-test-v1',testId])).digest('hex').slice(0,32);
  const body=payload(event,String(driverRole.id),ref,now());
  // Distinguish the test at a glance and from historical welcome parsers.
  body.content='**TEST ONLY — no member roles have changed.**';
  body.allowed_mentions={parse:[],users:[],roles:[]};
  body.embeds[0].title='TEST — '+body.embeds[0].title;
  body.embeds[0].description='This is an automated delivery test. The bot is used as an example; this is not a real promotion.';
  body.embeds[0].footer.text='Kings Logistics • TEST • Ref '+ref;
  // The bot is a visual example only: no user or role can receive a ping.
  const history=await readPublicationWindow(get,CHANNEL,baseline,Date.now(),{allowEmpty:true});
  return deliverMemberPayload(get,post,body,bot.id,history);
}
async function main(){
  const key=process.env.DRIVER_STATE_KEY,token=process.env.DISCORD_BOT_TOKEN;
  if(!token)throw Error('Missing bot token.');
  const request=async(p,body)=>{
    const res=await fetch('https://discord.com/api/v10'+p,{method:body?'POST':'GET',headers:{Authorization:'Bot '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!res.ok)throw Error('Member Updates Discord request failed.');
    return res.json();
  };
  if(process.argv.includes('--verify-receipts')){
    if(process.argv.includes('--test-delivery'))throw Error('Conflicting Member Updates modes.');
    if(!fs.existsSync(FILE))throw Error('Member journal unavailable.');
    const result=await auditMemberReceipts({get:p=>request(p),key,state:decrypt(JSON.parse(fs.readFileSync(FILE,'utf8')),key)});
    console.log('MEMBER_UPDATES_RECEIPT_AUDIT '+JSON.stringify(result));
    if(result.unverified)process.exitCode=1;
    return;
  }
  if(process.argv.includes('--test-delivery')){
    const result=await testDelivery({get:p=>request(p),post:(p,b)=>request(p,b),key,
      testId:process.env.MEMBER_UPDATES_TEST_ID,baseline:process.env.MEMBER_UPDATES_TEST_BASELINE});
    console.log('MEMBER_UPDATES_TEST_VERIFIED '+JSON.stringify(result));
    return;
  }
  const result=await sync({get:p=>request(p),post:(p,b)=>request(p,b),key,
    load:()=>fs.existsSync(FILE)?decrypt(JSON.parse(fs.readFileSync(FILE,'utf8')),key):null,
    save:s=>{fs.mkdirSync(path.dirname(FILE),{recursive:true});fs.writeFileSync(FILE,JSON.stringify(encrypt(s,key),null,2)+'\n');}});
  console.log('MEMBER_UPDATES_SYNC '+JSON.stringify(result));
}
if(require.main===module)main().catch(()=>{console.error('MEMBER_UPDATES_SOURCE_OR_DELIVERY_UNVERIFIED');process.exitCode=1;});
module.exports={snapshot,classify,plans,payload,reference,encrypt,decrypt,sync,testDelivery,matches,assertDestination,auditMemberReceipts,GUILD,CHANNEL,WAIT,STAFF_ROLE_ID};

