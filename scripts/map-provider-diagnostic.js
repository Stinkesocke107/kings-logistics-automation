'use strict';
// Exploratory one-time PUBLIC endpoint checks. No full-roster scanning and no
// player IDs, names, coordinates, personal data, or responses in logs.
const KINGS_VTC_ID=64284;
const ORIGIN='https://api.truckersmp.com/v2';
const MAX_BODY_BYTES=128*1024;

async function checkedGet(url, transport=fetch,maxBytes=MAX_BODY_BYTES) {
  const response=await transport(url,{method:'GET',redirect:'error',
    headers:{Accept:'application/json','User-Agent':'KingsLogisticsMapDiagnostics/1.0'},
    signal:AbortSignal.timeout(7000)});
  const contentLength=Number(response.headers?.get?.('content-length')||0);
  if(Number.isFinite(contentLength)&&contentLength>maxBytes){
    return {status:response.status,json:false,shape:'body-too-large'};
  }
  if(!response.ok)return {status:response.status,json:false,shape:'http-rejected'};
  const text=await response.text();
  if(Buffer.byteLength(text)>maxBytes)
    return {status:response.status,json:false,shape:'body-too-large'};
  try{
    const parsed=JSON.parse(text);
    return {status:response.status,json:true,shape:classifyShape(parsed),data:parsed};
  }catch{return {status:response.status,json:false,shape:'invalid-json'};}
}
function classifyShape(value) {
  if(Array.isArray(value))return 'json-array';
  if(!value||typeof value!=='object')return 'json-scalar';
  if(value.Success===true&&Array.isArray(value.Data))return 'map-area-list';
  if(typeof value.online==='boolean'||typeof value.response?.online==='boolean')
    return 'online-status-object';
  if(value.response&&typeof value.response==='object')return 'response-object';
  return 'json-object';
}
function safeResult(name, response) {
  // Never log JSON data, player identifiers or the query string.
  return name+': HTTP '+response.status+'; '+response.shape;
}
async function main(transport=fetch, emit=console.log) {
  const roster=await checkedGet(ORIGIN+'/vtc/'+KINGS_VTC_ID+'/members',transport);
  if(!roster.json||!Array.isArray(roster.data?.response?.members))
    throw Error('Official Kings VTC roster unavailable. No candidate probes attempted.');
  const member=roster.data.response.members.find(m=>
    Number.isSafeInteger(m?.user_id)&&m.user_id>0);
  if(!member)throw Error('Roster did not expose a safe numeric TMP identifier.');
  emit('Official Kings VTC members verified: '+roster.data.response.members.length+
    '. Sampling one member without logging identity.');
  const candidates=[
    ['TruckersMP Map Doko','https://tracker.ets2map.com/v2/doko/'+member.user_id],
    ['Trucky documented map player API','https://api.truckyapp.com/v3/map/online?playerID='+member.user_id]
  ];
  for(const [name,url] of candidates){
    try{emit(safeResult(name,await checkedGet(url,transport)));}
    catch(error){
      emit(name+': request unavailable ('+
        (error?.name==='TimeoutError'||error?.name==='AbortError'?'timeout':'network/error')+').');
    }
  }
  emit('No candidate approved: complete, independent API coverage and access terms remain unverified.');
}
// One-time official endpoint audit: use real public IDs only in memory,
// verify both HTTP and application response, log fixed labels only.
async function officialAudit(transport=fetch,emit=console.log){
  const results={};
  async function check(label,url,validate,maxBytes=2*1024*1024){
    try{
      const r=await checkedGet(url,transport,maxBytes);
      const ok=r.json&&validate(r.data)===true;
      results[label]=ok;
      emit('TMP_API_AUDIT '+label+': '+(ok?'verified':'unverified')+'; HTTP '+r.status);
      return ok?r.data:null;
    }catch{results[label]=false;emit('TMP_API_AUDIT '+label+': unverified; request failed');return null;}
  }
  const ok=r=>r?.error===false||r?.error==='false';
  const base=ORIGIN+'/vtc/'+KINGS_VTC_ID;
  const [roster,,,events]=await Promise.all([
    check('vtc-members',base+'/members',r=>ok(r)&&Array.isArray(r.response?.members)),
    check('vtc-roles',base+'/roles',r=>ok(r)&&Array.isArray(r.response?.roles)),
    check('vtc-news',base+'/news',r=>ok(r)&&Array.isArray(r.response?.news)),
    check('event-index',ORIGIN+'/events',r=>ok(r)&&['featured','today','now','upcoming'].some(k=>Array.isArray(r.response?.[k]))),
    check('servers',ORIGIN+'/servers',r=>ok(r)&&Array.isArray(r.response)&&r.response.length>0),
    check('city-ets2','https://map.truckersmp.com/locations_ets2.min.json',r=>Array.isArray(r)&&r.length>0,8*1024*1024),
    check('city-ats','https://map.truckersmp.com/locations_ats.min.json',r=>Array.isArray(r)&&r.length>0,8*1024*1024)
  ]);
  const member=roster?.response?.members.find(m=>Number.isSafeInteger(m?.user_id)&&m.user_id>0);
  const event=['featured','today','now','upcoming'].flatMap(k=>Array.isArray(events?.response?.[k])?events.response[k]:[]).find(e=>Number.isSafeInteger(e?.id)&&e.id>0);
  if(member)await check('player-profile',ORIGIN+'/player/'+member.user_id,r=>ok(r)&&Number(r.response?.id)===member.user_id);
  else{results['player-profile']=false;emit('TMP_API_AUDIT player-profile: unverified; no valid roster sample');}
  if(event)await check('event-detail',ORIGIN+'/events/'+event.id,r=>ok(r)&&Number(r.response?.id)===event.id);
  else{results['event-detail']=false;emit('TMP_API_AUDIT event-detail: unverified; no valid event sample');}
  emit('TMP_API_AUDIT_SUMMARY '+Object.values(results).filter(Boolean).length+'/'+Object.keys(results).length+' verified; read-only.');
  return results;
}
if(require.main===module){
  const task=process.argv.includes('--official-audit')?
    officialAudit().then(results=>{if(Object.values(results).some(ok=>!ok))process.exitCode=1;}):main();
  task.catch(e=>{console.error('Diagnostic unavailable (details withheld).');
    process.exitCode=1;});
}
module.exports={checkedGet,classifyShape,safeResult,main,officialAudit};
