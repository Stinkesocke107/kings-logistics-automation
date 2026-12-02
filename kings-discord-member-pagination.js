'use strict';
// A partial Discord guild member response must never drive a personnel write
// or an announcement. Read-only bounded enumeration; no credentials/logs.
const MAX_PAGES=20, LIMIT=1000;
const ID=/^[1-9]\d{16,19}$/;
async function readCompleteGuildMembers(get,guildId,{maxPages=MAX_PAGES}={}){
  if(typeof get!=='function'||!ID.test(String(guildId))||
     !Number.isInteger(maxPages)||maxPages<1||maxPages>MAX_PAGES)
    throw Error('Invalid Discord member scan configuration.');
  const members=[],seen=new Set();let after=null;
  for(let page=0;page<maxPages;page++){
    const q=new URLSearchParams({limit:String(LIMIT)});
    if(after!==null)q.set('after',after);
    const batch=await get('/guilds/'+guildId+'/members?'+q);
    if(!Array.isArray(batch)||batch.length>LIMIT)
      throw Error('Invalid Discord guild member page.');
    let maximum=after;
    for(const member of batch){
      const id=member?.user?.id;
      if(typeof id!=='string'||!ID.test(id)||!Array.isArray(member.roles)||
         seen.has(id)||(after!==null&&BigInt(id)<=BigInt(after)))
        throw Error('Incomplete Discord guild member scan: invalid or duplicate member.');
      seen.add(id);
      if(maximum===null||BigInt(id)>BigInt(maximum))maximum=id;
      members.push(member);
    }
    if(batch.length<LIMIT){
      if(!members.length)throw Error('Empty Discord guild member source.');
      return members;
    }
    after=maximum;
  }
  throw Error('Incomplete Discord guild member scan: safe pagination limit reached.');
}
module.exports={readCompleteGuildMembers};
