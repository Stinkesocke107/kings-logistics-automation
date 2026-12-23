'use strict';
// Active Driver/HR integrity compares only like-for-like Discord cohorts.
// No platform calls, personnel records, Discord identifiers or state writes.
const DISCORD_SOURCE='discord-kings-driver-role';
const UPDATE_AUTHORITY='discord-driver-and-trial-role-v2';
const LOYALTY_SOURCE='management-private-kings-date-register';
const isDiscordDriver=driver=>driver?.version===4||driver?.source===DISCORD_SOURCE;
const count=n=>Number.isSafeInteger(n)&&n>=0;
const fresh=(value,minutes,now)=>{
  const at=Date.parse(value||'');
  return Number.isFinite(at)&&at<=now+60000&&now-at<=minutes*60000;
};
function discordDriverConsensus(driver,updates,loyalty,now=Date.now()){
  const checks=[],issues=[];
  function requireCheck(id,ok,message,details={},severity='critical'){
    checks.push({check:id,ok:!!ok,details});
    if(!ok)issues.push({id,severity,system:'Discord Driver Integrity',message,details});
  }
  const driverOk=driver?.source===DISCORD_SOURCE&&driver.version===4&&driver.loaRetired===true&&
    [driver.currentDrivers,driver.trialOnly,driver.registeredKingsDates,driver.unregisteredDrivers].every(count)&&
    driver.currentDrivers>0&&driver.registeredKingsDates+driver.unregisteredDrivers===driver.currentDrivers&&
    driver.onlineNow===null&&driver.onlineObservationStatus==='not-applicable-discord-only'&&
    fresh(driver.updatedAt,160,now);
  requireCheck('integrity-discord-driver-source',driverOk,'Discord Driver Management summary is invalid or stale.');
  const updatesOk=updates?.authority===UPDATE_AUTHORITY&&
    [updates.currentDrivers,updates.currentFullDrivers,updates.currentTrialDrivers].every(count)&&
    updates.currentFullDrivers+updates.currentTrialDrivers===updates.currentDrivers&&
    fresh(updates.updatedAt,160,now);
  requireCheck('integrity-discord-member-updates-source',updatesOk,'Discord Driver/Trial observation is invalid or stale.');
  if(driverOk&&updatesOk){
    const details={managementDrivers:driver.currentDrivers,updatesDrivers:updates.currentFullDrivers,
      managementTrials:driver.trialOnly,updatesTrials:updates.currentTrialDrivers};
    const difference=Math.abs(driver.currentDrivers-updates.currentFullDrivers)+Math.abs(driver.trialOnly-updates.currentTrialDrivers);
    requireCheck('integrity-discord-driver-count-consensus',difference===0,
      'Discord Driver and Trial counts differ between Driver Management and Driver Updates.',details,difference>=5?'critical':'warning');
  }
  const loyaltyOk=loyalty?.version===4&&loyalty.source===LOYALTY_SOURCE&&loyalty.registrationChannelActive===true&&
    [loyalty.currentDrivers,loyalty.registeredKingsDates,loyalty.unregisteredDrivers].every(count)&&
    loyalty.registeredKingsDates+loyalty.unregisteredDrivers===loyalty.currentDrivers&&
    fresh(loyalty.updatedAt,2400,now);
  requireCheck('integrity-discord-loyalty-source',loyaltyOk,'Current protected Discord Loyalty register aggregate is invalid or stale.',{},'warning');
  if(driverOk&&loyaltyOk){
    const details={managementDrivers:driver.currentDrivers,loyaltyDrivers:loyalty.currentDrivers,
      managementRegistered:driver.registeredKingsDates,loyaltyRegistered:loyalty.registeredKingsDates};
    const difference=Math.abs(driver.currentDrivers-loyalty.currentDrivers);
    const matches=difference===0&&driver.registeredKingsDates===loyalty.registeredKingsDates&&
      driver.unregisteredDrivers===loyalty.unregisteredDrivers;
    requireCheck('integrity-discord-register-consensus',matches,'Driver Management and protected Loyalty register aggregates differ; check observation times and original records.',details,difference>=5?'critical':'warning');
  }
  return {checks,issues};
}
module.exports={isDiscordDriver,discordDriverConsensus};
