'use strict';
// A bounded, serialized GET-only reader. No mutating request or private
// response body is logged or retried. Discord specifies retry_after in seconds.
const DEFAULT_TIMEOUT_MS=15000, MAX_RETRY_WAIT_MS=45000;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function retryMillis(value){
  if(value===undefined||value===null||(typeof value==='string'&&value.trim()===''))return null;
  if(typeof value!=='number'&&typeof value!=='string')return null;
  const seconds=Number(value);
  return Number.isFinite(seconds)&&seconds>=0?Math.ceil(seconds*1000):null;
}
async function discordRetryWait(response){
  const header=retryMillis(response.headers?.get?.('retry-after'));
  let body=null;
  try{body=retryMillis((await response.json())?.retry_after);}catch{}
  const values=[header,body].filter(v=>v!==null);
  // Honor the longer credible server instruction; never clamp it down.
  return values.length?Math.max(...values)+250:null;
}
function createDiscordGet({token,userAgent,transport=fetch,wait=sleep,timeoutMs=DEFAULT_TIMEOUT_MS,maxRetryWaitMs=MAX_RETRY_WAIT_MS,trackOperation=operation=>operation()}={}){
  if(typeof token!=='string'||!token||typeof userAgent!=='string'||!userAgent)throw Error('Discord GET credential or client unavailable.');
  let tail=Promise.resolve(),blocked=false;
  async function get(route){
    if(blocked)throw Error('Discord GET deferred after rate limit; source unverified.');
    if(typeof route!=='string'||!/^\/(guilds|channels|users)\//.test(route)||route.includes('\\')||route.includes('#')||route.includes('..'))throw Error('Discord GET route invalid.');
    for(let attempt=0;attempt<2;attempt++){
      let response;
      try{response=await transport('https://discord.com/api/v10'+route,{
        method:'GET',[Symbol.for('kings.discord.get-once')]:true,headers:{Authorization:'Bot '+token,Accept:'application/json','User-Agent':userAgent},signal:AbortSignal.timeout(timeoutMs),redirect:'error'
      });}catch{
        if(attempt!==0)throw Error('Discord GET transport unavailable; source unverified.');
        await wait(1000);continue;
      }
      if(response.ok){
        try{return await response.json();}catch{throw Error('Discord GET response invalid; source unverified.');}
      }
      if(response.status!==429){
        if(attempt===0&&([408,425].includes(response.status)||response.status>=500)){await wait(1000);continue;}
        throw Error('Discord GET HTTP '+Number(response.status)+'; source unverified.');
      }
      const delay=await discordRetryWait(response);
      if(attempt!==0||delay===null||delay>maxRetryWaitMs){blocked=true;throw Error('Discord GET rate limit deferred; source unverified.');}
      await wait(delay);
    }
  }
  // Serialize all GETs in this reader, including Promise.all callers. A terminal
  // rate-limit blocks queued and subsequent requests rather than sending a burst.
  return route=>{
    const task=tail.then(()=>{
      if(blocked)throw Error('Discord GET deferred after rate limit; source unverified.');
      return trackOperation(()=>get(route));
    });
    tail=task.catch(()=>{});
    return task;
  };
}
module.exports={createDiscordGet,discordRetryWait};
