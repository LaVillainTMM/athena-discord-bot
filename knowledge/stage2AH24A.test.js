import test from "node:test";
import assert from "node:assert/strict";
import {clientPlatform,createChatLane} from "../api/clientReliability.js";
import {speechSSML,voiceProfileStatus} from "../core/voiceProfile.js";
import {accountHistory} from "../api/accountHistoryPolicy.js";
import {deviceCommand} from "../api/deviceCommands.js";
import {candidateWindow} from "./searchCandidateWindow.js";

test("platform comes from the authenticated device",()=>{
  assert.equal(clientPlatform({platform:"android"}),"mobile");
  assert.equal(clientPlatform({platform:"windows"}),"desktop");
  assert.equal(clientPlatform({platform:"xbox"}),"xbox");
  assert.throws(()=>clientPlatform({platform:"other"}));
});

test("bounded chat admission and idempotent release",()=>{
  const enter=createChatLane(2), a=enter("a"), b=enter("b");
  assert.equal(enter("a"),null);
  assert.equal(enter("c"),null);
  a();
  const c=enter("c");
  assert.equal(typeof c,"function");
  a();
  assert.equal(enter("d"),null);
  b();
  c();
  assert.equal(typeof enter("d"),"function");
});

test("preferred voice and escaped SSML, no secret in status",()=>{
  assert.match(speechSSML("<&>"),/en-GB-SoniaNeural/);
  assert.match(speechSSML("<&>"),/&lt;&amp;&gt;/);
  assert.doesNotMatch(
    voiceProfileStatus({AZURE_SPEECH_KEY:"private-secret"}),
    /private-secret/
  );
});

test("malformed pair and revoke do not fall through to chat",()=>{
  assert.equal(deviceCommand("Athena pair android bad").action,"invalid");
  assert.equal(deviceCommand("Athena revoke android bad").action,"invalid");
});

test("candidate window scans at most two pages and excludes unapproved records",async()=>{
  const docs=Array.from({length:30},(_,i)=>({
    id:"d"+i,
    data:()=>({content:"unreviewed"})
  }));

  let reads=0;

  const q={
    get:async()=>{
      reads++;
      return {docs,size:30};
    },
    startAfter:()=>({
      get:async()=>{
        reads++;
        return {docs,size:30};
      }
    })
  };

  const r=await candidateWindow(q);

  assert.equal(reads,2);
  assert.equal(r.rawCandidateCount,60);
  assert.equal(r.ineligibleCount,60);
  assert.equal(r.candidates.length,0);
});

test("account history scans disallowed rows without dropping valid next page",async()=>{

  const account={identity:"u",owner:"o"};

  const docs=Array.from({length:75},(_,i)=>({
    id:"d"+i,
    data:()=>({
      athena_user_id:"u",
      discord_user_id:"o",
      platform:"discord",
      conversation_scope:i<25?"unknown":"private_dm",
      is_ai_response:true,
      text:"m"+i,
      response:"r",
      createdAt:{toDate:()=>new Date(0)}
    })
  }));

  const make=(start=0)=>({
    where(){return this},
    orderBy(){return this},
    limit(){return this},
    startAfter(doc){
      return make(docs.findIndex(d=>d.id===doc.id)+1);
    },
    doc(id){
      return {
        get:async()=>({
          ...docs.find(d=>d.id===id),
          exists:true,
          data:docs.find(d=>d.id===id).data
        })
      };
    },
    async get(){
      const page=docs.slice(start,start+25);
      return {docs:page,size:page.length};
    }
  });

  const db={collection:()=>make()};

  const first=await accountHistory(db,account,null);

  assert.equal(first.messages.length,25);
  assert.equal(first.messages[0].text,"m25");
  assert.equal(first.nextCursor,"d49");

  const second=await accountHistory(
    db,
    account,
    first.nextCursor
  );

  assert.equal(second.messages[0].text,"m50");
  assert.equal(second.messages.length,25);
});
