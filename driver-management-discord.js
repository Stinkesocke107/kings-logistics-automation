'use strict';
// Active Discord-only Driver membership writer. CEO retired leave/LOA.
// The previous encrypted leave container is archival: never read, decrypt,
// rewrite, or interpret it here. No command channel or Discord message writes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {decodeState,readScope}=require('./driver-management-discord-migration');
const {compareRegisterMembership}=require('./driver-register-completeness');
const ID=/^[1-9]\d{16,19}$/;
const SOURCE='discord-kings-driver-role';
const DOMAIN='kings-driver-management-v1';
const STORE='data';
function requireState(ok){if(!ok)throw Error('Discord Driver Management state invalid; no state reset.');}
function encrypt(value,secret,domain=DOMAIN,version=4){
  requireState(typeof secret==='string'&&secret.length>=32);
  const iv=crypto.randomBytes(12),key=crypto.createHash('sha256').update(domain+'\0').update(secret).digest();
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  return {version,encrypted:true,algorithm:'aes-256-gcm',iv:iv.toString('base64'),
    authTag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
}
function migrateMembership(management,now){
  if(management?.version===4&&management.source===SOURCE){
    requireState(Array.isArray(management.drivers)&&management.legacyArchive?.version===3&&
      Array.isArray(management.legacyArchive.drivers));
    return {management,migrated:false};
  }
  requireState(management?.version===3&&Array.isArray(management.drivers));
  return {management:{source:SOURCE,version:4,initializedAt:now.toISOString(),drivers:[],legacyArchive:management},migrated:true};
}
function projectMembership(management,scope,now){
  requireState(Number.isFinite(now.getTime())&&Array.isArray(scope.current)&&scope.current.length>0&&
    Array.isArray(scope.trials)&&scope.register?.records instanceof Map);
  const active=new Set(scope.current.map(m=>m?.user?.id));
  const trials=new Set(scope.trials.map(m=>m?.user?.id));
  requireState(active.size===scope.current.length&&trials.size===scope.trials.length&&
    [...active,...trials].every(id=>typeof id==='string'&&ID.test(id))&&
    [...trials].every(id=>!active.has(id)));
  const records=scope.register.records;
  management.updatedAt=now.toISOString();
  management.drivers=scope.current.map(m=>{
    const d=records.get(m.user.id);
    requireState(!records.has(m.user.id)||(d instanceof Date&&Number.isFinite(d.getTime())&&d<=now));
    return {discordId:m.user.id,current:true,joinDate:d?d.toISOString():null};
  }).sort((a,b)=>a.discordId.localeCompare(b.discordId));
  const registered=management.drivers.filter(d=>d.joinDate!==null).length;
  // Same verified full roster and private register used by registration review.
  // Persist only the existing aggregate partition in the encrypted Driver state;
  // do not append historical identities to the public aggregate.
  requireState(records.size===scope.register.identities?.size&&[...records.keys()].every(id=>scope.register.identities.has(id)));
  const comparison=compareRegisterMembership({drivers:[
    ...scope.current.map(m=>({discordId:m.user.id,role:'Driver'})),
    ...scope.trials.map(m=>({discordId:m.user.id,role:'Trial'}))
  ],members:scope.members,register:scope.register,checkedAt:now}).counts;
  requireState(comparison.activeRegistered===registered&&comparison.missingActive===active.size-registered&&comparison.currentTrialOnly===trials.size);
  management.registrationComparison={version:1,observedAt:management.updatedAt,
    source:'discord-private-register-comparison',counts:comparison};
  return {version:4,source:SOURCE,mode:'advisory-only',updatedAt:now.toISOString(),
    currentDrivers:active.size,trialOnly:trials.size,registeredKingsDates:registered,
    unregisteredDrivers:active.size-registered,
    // Legacy aggregate-only v4 consumers retain zero placeholders until
    // removed from historical compatibility readers. Never derive them from
    // a leave archive, expose personal leave data, or display them as policy.
    loaRetired:true,activeLoa:0,scheduledLoa:0,
    onlineNow:null,onlineObservationStatus:'not-applicable-discord-only',
    activity:{approvedLeave:0,unknown:active.size},tenure:{},
    note:'Discord membership and original register only; no activity or external platform checks, no personnel actions.'};
}
async function runMembership({mode,token,secret,read,write,scopeReader=readScope,now=new Date()}){
  requireState(['initialize','apply','preview'].includes(mode));
  const old=decodeState(read('driver-management.json'),secret,DOMAIN);
  const {management,migrated}=migrateMembership(old,now);
  const scope=await scopeReader(token,undefined,{includeCommandScope:false});
  const summary=projectMembership(management,scope,now);
  if(mode!=='preview'){
    write('driver-management.json',encrypt(management,secret));
    write('driver-management-summary.json',summary);
  }
  return {mode,migrated,drivers:summary.currentDrivers,trial:summary.trialOnly,
    registered:summary.registeredKingsDates,missing:summary.unregisteredDrivers,
    legacyDriversPreserved:management.legacyArchive.drivers.length,loaRetired:true,
    externalApiQueries:0,roleWrites:0,stateWrites:mode==='preview'?0:2,loaArchiveWrites:0};
}
async function main(){
  const result=await runMembership({token:process.env.DISCORD_BOT_TOKEN,secret:process.env.DRIVER_STATE_KEY,
    mode:process.env.KINGS_DISCORD_MANAGEMENT_MODE,
    read:name=>JSON.parse(fs.readFileSync(path.join(__dirname,STORE,name),'utf8')),
    write:(name,value)=>fs.writeFileSync(path.join(__dirname,STORE,name),JSON.stringify(value,null,2)+'\n')});
  console.log('Discord Driver Management: '+JSON.stringify(result));
}
if(require.main===module)main().catch(()=>{console.error('Discord Driver Management failed closed; private details withheld.');process.exitCode=1;});
module.exports={SOURCE,encrypt,migrateMembership,projectMembership,runMembership};
