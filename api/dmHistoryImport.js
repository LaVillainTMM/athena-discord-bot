import {createHash} from "node:crypto";
const snow=v=>typeof v==="string"&&/^\d{17,20}$/.test(v);
const privateCredential=/athena_registered_|\bpair android\b|BEGIN (?:RSA )?PRIVATE KEY|\b(?:api[_ -]?key|password|passphrase|token)\s*[:=]/i;
export function referencedPairs(page,owner,bot,channel){
  if(!Array.isArray(page)||page.length>25||!snow(owner)||!snow(bot)||!snow(channel)||owner===bot)return [];
  const byId=new Map(page.map(m=>[m.id,m]));
  const valid=m=>m&&!m.system&&snow(m.id)&&m.channelId===channel&&typeof m.content==="string"&&m.content.trim()&&m.content.length<=4000&&
    !privateCredential.test(m.content)&&!(m.attachments?.size>0)&&Number.isFinite(m.createdTimestamp);
  const pairs=[];
  for(const reply of page){
    if(!valid(reply)||reply.author?.id!==bot||!snow(reply.reference?.messageId))continue;
    const source=byId.get(reply.reference.messageId);
    if(!valid(source)||source.author?.id!==owner||BigInt(source.id)>=BigInt(reply.id)||
       (reply.reference.channelId&&reply.reference.channelId!==channel))continue;
    pairs.push({requestId:source.id,replyId:reply.id,text:source.content,response:reply.content,createdAt:reply.createdTimestamp,
      replyStatus:/conversation models are temporarily unavailable|no usable answer|device request unavailable/i.test(reply.content)?"unavailable":"imported"});
  }
  return pairs;
}
export async function saveReferencedPair(db,account,pair){
  if(!snow(account?.owner)||typeof account.identity!=="string"||!account.identity||!snow(pair.requestId)||!snow(pair.replyId))return false;
  const ref=db.collection("messages").doc(createHash("sha256").update(JSON.stringify(["discord_referenced_pair_v1",account.owner,account.identity,pair.requestId,pair.replyId])).digest("hex"));
  return db.runTransaction(async tx=>{
    const old=await tx.get(ref);
    if(old.exists)return false;
    tx.create(ref,{athena_user_id:account.identity,discord_user_id:account.owner,platform:"discord",conversation_scope:"private_dm",
      is_ai_response:true,text:pair.text,response:pair.response,replyStatus:pair.replyStatus,createdAt:new Date(pair.createdAt),
      importPolicy:"explicit_reference_only_v1",discordMessageId:pair.requestId,discordReplyId:pair.replyId});
    return true;
  },{maxAttempts:1});
}
