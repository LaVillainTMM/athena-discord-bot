import {referencedPairs,saveReferencedPair} from "./dmHistoryImport.js";
// Read-only owner/bot DM history plus explicit owner-authorized private import. No model access.
const ID=/^[0-9]{17,20}$/;
const MAX=25;
const snow=v=>typeof v==='string'&&ID.test(v);

const order=(a,b)=>
  BigInt(a.id)>BigInt(b.id)?-1:
  BigInt(a.id)<BigInt(b.id)?1:0;

export function parseDmRequest(body){
  if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).length!==2||body.consent!==true||
    !Object.hasOwn(body,'cursor')||
    !(body.cursor===null||snow(body.cursor)))
      throw Error('Invalid DM request');

  return body.cursor;
}

function registeredHistoryAccount(account){
  return account?.device?.platform==="android"&&account.device.scopes?.includes("owner_chat")&&
    snow(account.owner)&&typeof account.identity==="string"&&Boolean(account.identity);
}
export async function dmPage(client,account,cursor,allowRegistered=false,includePairs=false){
  if((account?.authKind!=='discord'&&!(allowRegistered&&registeredHistoryAccount(account)))||!snow(account.owner)||
    !(cursor===null||snow(cursor))||!client?.isReady?.()||
    client.user?.bot!==true||!snow(client.user.id)||
    client.user.id===account.owner)
      throw Error('DM unavailable');

  const channel=await client.users.createDM(
    account.owner,{force:true,cache:false}
  );

  if(channel?.type!==1||
    channel.recipientId!==account.owner||
    !snow(channel.id))
      throw Error('DM channel mismatch');

  const options={limit:MAX,cache:false};

  if(cursor!==null) options.before=cursor;

  const page=Array.from(
    (await channel.messages.fetch(options)).values()
  );

  if(page.length>MAX||
    new Set(page.map(m=>m.id)).size!==page.length||
    page.some(m=>!snow(m.id)||
      m.channelId!==channel.id||
      (m.author?.id!==account.owner&&
       m.author?.id!==client.user.id)||
      (cursor!==null&&BigInt(m.id)>=BigInt(cursor))))
        throw Error('DM page mismatch');

  page.sort(order);

  const messages=[];

  for(const m of page){
    if(m.system||
      typeof m.content!=='string'||
      !m.content.trim()) continue;

    const date=new Date(m.createdTimestamp);

    if(!Number.isFinite(date.getTime())) continue;

    messages.push({
      speaker:m.author.id===account.owner?'owner':'athena',
      at:date.toISOString(),
      text:m.content.slice(0,4000),
      truncated:m.content.length>4000
    });
  }

  return {
    messages,
    nextCursor:page.length===MAX?page.at(-1).id:null,
    scanned:page.length,
    ...(includePairs?{pairs:referencedPairs(page,account.owner,client.user.id,channel.id)}:{})
  };
}

export function registerDirectDmHistory(app,auth,json,client,db=null){
  let active=0;
  const cooldown=new Map();

  function route(path,registered,importing=false){app.post(
    path,
    auth,
    json({limit:'2kb',inflate:false}),
    async(req,res)=>{
      const a=req.athenaClient;

      if((registered?!registeredHistoryAccount(a):a?.authKind!=='discord')||!snow(a.owner))
        return res.sendStatus(403);

      let cursor;

      try{cursor=parseDmRequest(req.body);}
      catch{return res.sendStatus(400);}

      const now=Date.now();

      if(active>=2||(cooldown.get(a.owner)||0)>now)
        return res.sendStatus(429);

      for(const [id,until] of cooldown)
        if(until<=now) cooldown.delete(id);

      cooldown.set(a.owner,now+2000);
      active++;

      try{
        const page=await dmPage(client,a,cursor,registered,importing);
        if(importing){
          let saved=0,already=0,failed=0;
          for(const pair of page.pairs){
            try{if(await saveReferencedPair(db,a,pair))saved++;else already++;}catch{failed++;}
          }
          return res.json({scanned:page.scanned,eligible:page.pairs.length,saved,already,failed,nextCursor:page.nextCursor});
        }
        return res.json(page);
      }catch{
        return res.sendStatus(503);
      }finally{
        active--;
      }
    }
  );}
  route('/api/client/discord-dm-history',false);
  route('/api/client/device-discord-dm-history',true);
  if(db)route('/api/client/import-discord-dm-history',false,true);
}