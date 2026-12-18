'use strict';
// Aggregate, run-local map validation evidence. No player identities,
// coordinates, provider payloads, Discord IDs or URLs are retained.
const fs=require('fs');
const path=require('node:path');
const FILE=path.join(__dirname,'output','live-map-coverage.json');
const REASONS=new Set(['probe-started','probe-passed','probe-unavailable',
  'scan-started','directory-unverified','directory-changed','population-mismatch','identity-unverified',
  'provider-timeout','provider-circuit-open','provider-http','provider-response-unverified',
  'provider-request-failed','all-servers-verified']);
const SCAN_FAILURES=new Set(['population-mismatch','identity-unverified','provider-timeout',
  'provider-circuit-open','provider-http','provider-response-unverified','provider-request-failed']);
function safeCoverage(value,now=Date.now()){
  const timestamp=Date.parse(value?.checkedAt||'');
  if(value?.version!==1||!REASONS.has(value.reason)||!Number.isFinite(timestamp)||
     timestamp<=0||timestamp>now+5*60000||now-timestamp>25*60000)return null;
  const {reason,serversChecked,serversExpected}=value;
  if(!Number.isSafeInteger(serversChecked)||!Number.isSafeInteger(serversExpected)||
     serversChecked<0||serversExpected<0||serversExpected>1000||serversChecked>serversExpected)return null;
  if(SCAN_FAILURES.has(reason)&&(serversExpected===0||serversChecked>=serversExpected))return null;
  if(reason==='all-servers-verified'&&(serversExpected===0||serversChecked!==serversExpected))return null;
  if(!SCAN_FAILURES.has(reason)&&reason!=='all-servers-verified'&&(serversChecked!==0||serversExpected!==0))return null;
  const output={version:1,reason,checkedAt:new Date(timestamp).toISOString(),serversChecked,serversExpected};
  // Counts of all public players only; no server/player identities or payload.
  if(reason==='population-mismatch'&&value.population){
    const {officialBefore,mapCount,officialAfter}=value.population;
    const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000;
    if(valid(mapCount)&&(officialBefore===null||valid(officialBefore))&&
       (officialAfter===null||valid(officialAfter))&&mapCount!==officialAfter)
      output.population={officialBefore,mapCount,officialAfter};
  }
  return output;
}
function writeCoverage(reason,serversChecked=0,serversExpected=0,population=null){
  const evidence=safeCoverage({version:1,reason,checkedAt:new Date().toISOString(),serversChecked,serversExpected,population});
  if(!evidence)throw Error('Invalid map coverage evidence');
  fs.mkdirSync(path.dirname(FILE),{recursive:true});
  fs.writeFileSync(FILE,JSON.stringify(evidence,null,2)+'\n','utf8');
}
function readCoverage(){
  try{return safeCoverage(JSON.parse(fs.readFileSync(FILE,'utf8')));}
  catch{return null;}
}
function fallbackCoverage(delivery,now=Date.now()){
  if(delivery?.version!==1||delivery.mode!=='fallback-delivered'||
     delivery.allDisplaysVerified!==true||delivery.livePlayerCountsAvailable!==false||
     !['official-vtc-and-servers','official-vtc-only','recent-roster','status-only'].includes(delivery.source)||
     !Array.isArray(delivery.displaysVerified)||delivery.displaysVerified.length!==3||
     !['Live Tracker','Advanced Statistics','Central Overview'].every(x=>delivery.displaysVerified.includes(x)))return null;
  const coverage=safeCoverage(delivery.mapCoverage,now);
  const deliveryAt=Date.parse(delivery.checkedAt||'');
  if(!coverage||!Number.isFinite(deliveryAt)||deliveryAt>now+5*60000||
     now-deliveryAt>25*60000||deliveryAt<Date.parse(coverage.checkedAt)||
     deliveryAt-Date.parse(coverage.checkedAt)>15*60000||
     !(SCAN_FAILURES.has(coverage.reason)||coverage.reason==='probe-unavailable'||
       coverage.reason==='directory-unverified'||coverage.reason==='directory-changed'))return null;
  return coverage;
}
module.exports={writeCoverage,readCoverage,safeCoverage,fallbackCoverage};
