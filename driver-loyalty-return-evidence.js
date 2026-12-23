'use strict';
// Separate, bot-authored technical record. The original identity register
// is never changed. HR ticket IDs, recruiters and signers never leave HR.
const {applyMembershipBatch}=require('./driver-membership-history');
const {GUILD_ID,REGISTER_CHANNEL_ID}=require('./driver-register-completeness');
const HEADER='KINGS_LOYALTY_RETURN_V1';
const ID=/^[1-9]\d{16,19}$/;
const DAY=86400000,LOOKBACK=44*DAY,SETTLE=120000;
const POLICY_START=Date.parse('2026-12-22T00:00:00Z');
const atOf=id=>new Date(Number((BigInt(id)>>22n)+1420070400000n));
const validDate=d=>d instanceof Date&&Number.isFinite(d.getTime());
const dayOf=d=>d.toISOString().slice(0,10);

function formatReturnRecord(userId,grantId,now=new Date()){
  if(!ID.test(userId)||!ID.test(grantId)||!validDate(now))throw Error('Invalid verified Loyalty return.');
  const at=atOf(grantId);
  if(!validDate(at)||at.getTime()<POLICY_START||at>now)throw Error('Invalid verified Loyalty return date.');
  return HEADER+'\ndiscord_id: '+userId+'\nloyalty_start: '+dayOf(at)+'\ngrant_event_id: '+grantId;
}
function parseReturnRecord(content,now=new Date()){
  const raw=String(content||'').trim();
  if(!raw.startsWith('KINGS_LOYALTY_RETURN'))return null;
  const m=/^KINGS_LOYALTY_RETURN_V1\ndiscord_id: ([1-9]\d{16,19})\nloyalty_start: (\d{4}-\d{2}-\d{2})\ngrant_event_id: ([1-9]\d{16,19})$/.exec(raw);
  if(!m||raw!==formatReturnRecord(m[1],m[3],now))throw Error('Invalid private Loyalty return record.');
  return Object.freeze({userId:m[1],date:m[2],grantId:m[3]});
}
function isOwnedReturnMessage(message,{botId,guildId,channelId}={},now=new Date()){
  if(guildId!==GUILD_ID||channelId!==REGISTER_CHANNEL_ID||!ID.test(botId)||
    message?.author?.id!==botId||message.author.bot!==true||message.channel_id!==channelId||
    message.webhook_id||message.type!==0||message.edited_timestamp!==null||
    !Array.isArray(message.embeds)||message.embeds.length||
    !Array.isArray(message.attachments)||message.attachments.length||!ID.test(message.id))return false;
  try{
    const row=parseReturnRecord(message.content,now);
    return Boolean(row&&message.content===formatReturnRecord(row.userId,row.grantId,now)&&
      atOf(message.id)>=atOf(row.grantId)&&atOf(message.id)<=now);
  }catch{return false;}
}

// Return dates must be corroborated by the *current* Driver grant. A
// previously saved record may survive audit retention, but not a changed
// membership, conflicting newer decision, or missing in-window grant.
function planReturnStarts({members,roleId,register,decisions,audit,now=new Date()}){
  if(!Array.isArray(members)||!ID.test(roleId)||!register?.enabled||
    !(register.records instanceof Map)||!(register.loyaltyReturns instanceof Map)||
    !(decisions instanceof Map)||!validDate(now)||audit?.complete!==true||
    !Array.isArray(audit.entries)||now.getTime()<POLICY_START)
    throw Error('Verified return sources unavailable.');
  const since=now.getTime()-LOOKBACK;
  if(audit.entries.some(e=>!ID.test(e?.id)||atOf(e.id).getTime()<since))
    throw Error('Invalid Loyalty return audit window.');
  const {history}=applyMembershipBatch({history:new Map(),cursor:null},{...audit,roleId,now});
  const ready=new Map(),pending=new Set(),create=[],active=new Set();
  for(const member of members){
    const id=member?.user?.id;
    if(!ID.test(id)||!Array.isArray(member.roles))throw Error('Incomplete Loyalty roster.');
    if(member.user.bot||!member.roles.includes(roleId))continue;
    if(active.has(id))throw Error('Duplicate Loyalty member.');
    active.add(id);
    const original=register.records.get(id);
    if(!validDate(original))continue; // original identity still required
    const saved=register.loyaltyReturns.get(id),decision=decisions.get(id);
    const events=history.get(id)?.events||[],last=events.at(-1),prev=events.at(-2);
    // A recent role transition after an earlier registered date is a review
    // signal only, never a reset. Discord server departure need not log a
    // role removal. Hold conflicting or unexplained current-role evidence.
    const likely=last&&Date.parse(last.at)>=POLICY_START&&
      (last.active===false||prev?.active===false||dayOf(original)<dayOf(new Date(last.at)));
    if(!saved&&!decision?.hasReturn&&!likely)continue;
    const hold=()=>pending.add(id);
    if(!decision||decision.conflict||decision.admission!=='return'||decision.decision!=='approved'||!decision.membershipStart){
      hold();continue;
    }
    const joined=Date.parse(member.joined_at),checked=Date.parse(decision.recordedAt);
    if(!Number.isFinite(joined)||!Number.isFinite(checked)||checked>now.getTime()){
      hold();continue;
    }
    const matches=grant=>{
      const at=atOf(grant);
      return at.getTime()>=POLICY_START&&dayOf(original)<dayOf(at)&&
        dayOf(at)===decision.membershipStart&&joined<=at.getTime()&&
        at.getTime()<=checked&&at.getTime()<=now.getTime()-SETTLE;
    };
    if(saved&&matches(saved.grantId)){
      const at=atOf(saved.grantId).getTime();
      if((last?.active===true&&last.id===saved.grantId&&prev?.active!==true)||
         (!last&&at<since)){
        ready.set(id,new Date(saved.date+'T00:00:00.000Z'));continue;
      }
    }
    if(last?.active!==true||prev?.active===true||!matches(last.id)||
       (saved&&BigInt(last.id)<=BigInt(saved.grantId))){
      hold();continue;
    }
    // A stored newer/current grant is required before the role plan uses
    // this date. Preview never writes or shows an unpersisted role delta.
    create.push(Object.freeze({userId:id,grantId:last.id,date:dayOf(atOf(last.id))}));
    hold();
  }
  return {ready,pending,create};
}
module.exports={HEADER,LOOKBACK,formatReturnRecord,parseReturnRecord,isOwnedReturnMessage,planReturnStarts};
