'use strict';
const {createHash}=require('node:crypto');
const {verifiedUtcInstant}=require('./convoy-time-utils');

const TARGET_MINUTES=5;
const MAX_AGE_MINUTES=15; // Three nominal intervals; GitHub can delay jobs.
const READY='SOURCE_CALENDAR_READONLY_READY';
const CALENDAR_FILE='output/convoy-calendar-proof.json';
const RECEIPT_FILE='output/convoy-shared-generation.json';

function generation(overview,nowMs=Date.now()){
  const source=overview?.sourceVerification;
  if(source?.complete!==true||!Number.isSafeInteger(nowMs))return null;
  const times=[source.generatedAt,source.finalizedAt,overview.generatedAt];
  const ms=times.map(verifiedUtcInstant);
  if(ms.some(t=>t===null||t>nowMs+60000||t<nowMs-MAX_AGE_MINUTES*60000)||
     ms[0]>ms[1]||ms[1]>ms[2])return null;
  return {sourceAt:times[0],finalizedAt:times[1],overviewAt:times[2]};
}
function digest(overview){
  return createHash('sha256').update(JSON.stringify(overview),'utf8').digest('hex');
}
// Mint only after the actual twelve-month Calendar reconciliation passes.
function makeCalendarProof(overview,nowMs=Date.now()){
  const gen=generation(overview,nowMs);
  if(!gen)return null;
  return {version:1,...gen,checkedAt:new Date(nowMs).toISOString(),overviewDigest:digest(overview)};
}
function matchesCalendarProof(result,overview,nowMs=Date.now()){
  const proof=result?.proof,gen=generation(overview,nowMs);
  if(result?.status!==READY||result.readOnly!==true||
     result.privateDetailsPublished!==false||result.freeSlotsCertified!==false||
     result.approvedEvents!==0||result.bookingsCreated!==0||
     !proof||proof.version!==1||!gen)return false;
  const checked=verifiedUtcInstant(proof.checkedAt);
  return checked!==null&&checked<=nowMs+60000&&checked>=nowMs-MAX_AGE_MINUTES*60000&&
    checked>=verifiedUtcInstant(gen.overviewAt)&&
    Object.entries(gen).every(([key,value])=>proof[key]===value)&&
    proof.overviewDigest===digest(overview);
}
// Public receipt contains timestamps and booleans only, not the hash or
// individual Event records, names, private links, staff or attachment metadata.
function publicReceipt(overview,result,nowMs=Date.now()){
  if(!matchesCalendarProof(result,overview,nowMs))throw Error('Shared Convoy generation no longer verified');
  return {version:1,status:'CONVOY_SHARED_GENERATION_VERIFIED',targetMinutes:TARGET_MINUTES,
    ...generation(overview,nowMs),calendarVerifiedAt:result.proof.checkedAt,
    overviewReadbackAt:new Date(nowMs).toISOString(),calendarVerified:true,
    overviewReadbackVerified:true,freeSlotsCertified:false};
}
module.exports={TARGET_MINUTES,MAX_AGE_MINUTES,READY,CALENDAR_FILE,RECEIPT_FILE,generation,
  makeCalendarProof,matchesCalendarProof,publicReceipt};
