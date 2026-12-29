const ID=/^[A-Za-z0-9_-]{1,128}$/;
const MAX=25;
const MAX_PAGES=4;

export function historyRow(data,account){

  if(!data||
    data.athena_user_id!==account.identity||
    data.discord_user_id!==account.owner||
    !['private_dm','shared'].includes(data.conversation_scope)||
    (account.privateOnly===true&&data.conversation_scope!=="private_dm")||
    !['discord','desktop','mobile','web','xbox'].includes(data.platform)||
    data.is_ai_response!==true||
    typeof data.text!=='string'||
    !data.text.trim()) return null;

  const privateDM=data.conversation_scope==='private_dm';
  const date=data.createdAt?.toDate?.();

  if(!(date instanceof Date)||
    !Number.isFinite(date.getTime())) return null;

  return {
    at:date.toISOString(),
    platform:data.platform,
    scope:data.conversation_scope,
    text:data.text.slice(0,4000),
    reply:privateDM&&typeof data.response==='string'
      ?data.response.slice(0,12000):null,
    truncated:data.text.length>4000||
      Boolean(privateDM&&data.response?.length>12000)
  };
}

export async function accountHistory(db,account,cursor){

  if(cursor!==null&&
    (typeof cursor!=='string'||!ID.test(cursor)))
      throw Error('Invalid cursor');

  const col=db.collection('messages');

  let q=col
    .where('athena_user_id','==',account.identity)
    .where('discord_user_id','==',account.owner)
    .orderBy('createdAt','desc')
    .limit(MAX);

  if(cursor!==null){

    const doc=await col.doc(cursor).get();
    const d=doc.data();

    if(!doc.exists||
      d?.athena_user_id!==account.identity||
      d?.discord_user_id!==account.owner||
      !d.createdAt)
        throw Error('Invalid cursor');

    q=q.startAfter(doc);
  }

  const messages=[];
  let nextCursor=null;

  for(let block=0;block<MAX_PAGES;block++){
    const page=await q.get();

    for(let i=0;i<page.docs.length;i++){
      const doc=page.docs[i];
      const row=historyRow(doc.data(),account);

      if(row) messages.push(row);

      if(messages.length===MAX){
        return {
          messages,
          nextCursor:i+1<page.docs.length||page.size===MAX
            ?doc.id:null
        };
      }
    }

    if(page.size<MAX)
      return {messages,nextCursor:null};

    const last=page.docs.at(-1);
    nextCursor=last.id;
    q=q.startAfter(last);
  }

  return {messages,nextCursor};
}
