'use strict';
// Deliberately narrow request authority shared by the private register readers.
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('./driver-register-completeness');
const ID=/^[1-9]\d{16,19}$/;
const GUILD='/guilds/'+GUILD_ID,CHANNEL='/channels/'+REGISTER_CHANNEL_ID,ROUTE=CHANNEL+'/messages';
function returnRequest({token,mode='preview',transport=fetch}){
  if(!token||!['preview','live'].includes(mode))throw Error('Private Loyalty return credentials or mode unavailable.');
  return async(path,method='GET',body)=>{
    const oneMessage=path.startsWith(ROUTE+'/')&&ID.test(path.slice(ROUTE.length+1));
    const read=path==='/users/@me'||path===GUILD||path===GUILD+'/roles'||path===GUILD+'/channels'||
      path.startsWith(GUILD+'/members?')||path.startsWith(GUILD+'/audit-logs?')||
      path===CHANNEL||path.startsWith(ROUTE+'?')||oneMessage;
    if(!(method==='GET'&&read)&&!(method==='POST'&&mode==='live'&&path===ROUTE))
      throw Error('Loyalty return request outside authorized scope.');
    const reply=await transport('https://discord.com/api/v10'+path,{method,headers:{
      Authorization:'Bot '+token,'Content-Type':'application/json','User-Agent':'Kings Private Loyalty Return/1.0'},
      body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!reply?.ok)throw Error('Private Loyalty return source HTTP '+Number(reply?.status||0)+'.');
    try{return await reply.json();}catch{throw Error('Private Loyalty return response invalid.');}
  };
}

module.exports={returnRequest};
