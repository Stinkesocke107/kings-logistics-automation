'use strict';
// HMAC reference exposes no person ID or joining date. The durable encrypted
// baseline records receipts only after exact readback. A retry of the SAME
// baseline rediscovers the same reference rather than POSTing again.
const crypto=require('node:crypto');
const {endpoint}=require('./discord-webhook-destination-audit');
const ID=/^[1-9]\d{16,19}$/;
const FOOTER='Kings Logistics • Driver Update';
const TITLES={joined:'👑 Welcome to the Kings Family!',promoted:'🎉 Congratulations on Becoming a Kings Driver!',departed:'👑 Kings Logistics Member Update'};
const EPOCH=1420070400000n;
const timeOf=id=>Number((BigInt(id)>>22n)+EPOCH);
function publicationRef({key,baselineAt,type,memberId}){
  if(typeof key!=='string'||key.length<32||!ID.test(String(memberId))||
    !Number.isFinite(Date.parse(baselineAt||''))||!Object.hasOwn(TITLES,type))
    throw Error('Invalid Driver publication reference inputs.');
  return crypto.createHmac('sha256',key).update(JSON.stringify(['kings-driver-publication-v1',baselineAt,type,String(memberId)])).digest('hex').slice(0,24);
}
function receiptMatches(message,expected){
  const embeds=Array.isArray(message?.embeds)?message.embeds:[];
  return ID.test(String(message?.id))&&String(message?.webhook_id)===expected.webhookId&&
    String(message?.channel_id)===expected.channelId&&message.content===expected.content&&
    message.mention_everyone!==true&&(!Array.isArray(message.mention_roles)||message.mention_roles.length===0)&&
    (!Array.isArray(message.mentions)||message.mentions.length<=1)&&embeds.length===1&&
    embeds[0]?.title===expected.title&&embeds[0]?.footer?.text===FOOTER+' • Ref '+expected.ref;
}
async function resolvePublisher({url,guildId,getDiscord,transport=fetch}){
  const config=endpoint(url);
  if(!config||!ID.test(String(guildId)))throw Error('Driver webhook configuration invalid.');
  const response=await transport(config.url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response?.ok)throw Error('Driver webhook destination unverified.');
  let info;
  try{info=await response.json();}catch{throw Error('Driver webhook destination unverified.');}
  if(String(info?.id)!==config.id||String(info?.guild_id)!==String(guildId)||
     !ID.test(String(info.channel_id))||Number(info.type)!==1)
    throw Error('Driver webhook destination unverified.');
  const channel=await getDiscord('/channels/'+info.channel_id);
  const name=String(channel?.name||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  if(String(channel?.id)!==String(info.channel_id)||String(channel.guild_id)!==String(guildId)||
     ![0,5].includes(Number(channel.type))||name!=='driver-updates')
    throw Error('Driver webhook is not in the verified Kings Driver Updates channel.');
  return {webhookId:config.id,channelId:String(info.channel_id),url:config.url};
}
async function readPublicationWindow(getDiscord,channelId,baselineAt,now=Date.now(),{allowEmpty=false}={}){
  const cutoff=Date.parse(baselineAt||'');
  if(!ID.test(String(channelId))||!Number.isFinite(cutoff)||cutoff>now)
    throw Error('Driver publication baseline timestamp unverified.');
  let before=null;
  const messages=[],seen=new Set();
  for(let i=0;i<20;i++){
    const q=new URLSearchParams({limit:'100'});if(before)q.set('before',before);
    const page=await getDiscord('/channels/'+channelId+'/messages?'+q);
    if(!Array.isArray(page)||page.length>100||(!allowEmpty&&!before&&!page.length))
      throw Error('Driver publication history unavailable; refusing new post.');
    let min=before,covered=false;
    for(const message of page){
      const id=String(message?.id||'');
      if(!ID.test(id)||seen.has(id)||(before&&BigInt(id)>=BigInt(before))||
         String(message.channel_id)!==String(channelId)||timeOf(id)>now+300000)
        throw Error('Driver publication history is incomplete or ambiguous.');
      seen.add(id);
      if(!min||BigInt(id)<BigInt(min))min=id;
      if(timeOf(id)<=cutoff)covered=true;
      else messages.push(message);
    }
    if(covered||page.length<100)return messages;
    before=min;
  }
  throw Error('Driver publication history exceeds safe scan bound.');
}
async function publishDriverBatch({events,key,baselineAt,publisher,getDiscord,send,now=Date.now()}){
  if(!Array.isArray(events)||!events.length||!publisher||typeof send!=='function')
    throw Error('Invalid Driver publication batch.');
  const history=await readPublicationWindow(getDiscord,publisher.channelId,baselineAt,now);
  const receipts=[],refs=new Set();
  for(const event of events){
    const type=event.type,memberId=String(event.memberId||'');
    const ref=publicationRef({key,baselineAt,type,memberId});
    if(refs.has(ref))throw Error('Duplicate Driver event in batch.');
    refs.add(ref);
    const body=event.payload;
    if(body?.content!=='<@'+memberId+'>'||body.embeds?.length!==1||
       body.embeds[0].title!==TITLES[type]||body.embeds[0].footer?.text!==FOOTER)
      throw Error('Driver event payload identity unverified.');
    const expected={...publisher,content:body.content,title:TITLES[type],ref};
    const owned=history.filter(m=>String(m.webhook_id)===publisher.webhookId);
    const tagged=owned.filter(m=>m.embeds?.some(e=>e.footer?.text===FOOTER+' • Ref '+ref));
    if(tagged.length>1||tagged.some(m=>!receiptMatches(m,expected)))
      throw Error('Driver publication reference ambiguous; operator review required.');
    // Before rollout, an old untagged post may have been delivered after
    // this baseline but not committed. Do not silently repeat or claim it.
    if(!tagged.length&&owned.some(m=>m.content===body.content&&
      m.embeds?.some(e=>e.title===expected.title&&e.footer?.text===FOOTER)))
      throw Error('Possible legacy Driver publication; operator review required.');
    let messageId=tagged[0]?.id;
    if(!messageId){
      const payload={...body,embeds:[{...body.embeds[0],footer:{...body.embeds[0].footer,text:FOOTER+' • Ref '+ref}}]};
      const posted=await send(payload,publisher.url);
      if(!ID.test(String(posted?.id))||!receiptMatches(posted,expected))
        throw Error('Driver webhook response unverified; retry only after history reconciliation.');
      messageId=String(posted.id);
    }
    const observed=await getDiscord('/channels/'+publisher.channelId+'/messages/'+messageId);
    if(String(observed?.id)!==String(messageId)||!receiptMatches(observed,expected))
      throw Error('Driver publication readback unverified; baseline retained.');
    receipts.push({reference:ref,type,messageId:String(messageId),checkedAt:new Date(now).toISOString()});
  }
  return receipts;
}
module.exports={publicationRef,receiptMatches,resolvePublisher,readPublicationWindow,publishDriverBatch};

