import test from "node:test";
import assert from "node:assert/strict";
import {chatModels,recoverConversation} from "./conversationRecovery.js";

test("explicit bounded models only",()=>assert.deepEqual(
  chatModels({
    GEMINI_MODEL:"gemini-first",
    ATHENA_CHAT_FALLBACK_MODELS:"gemini-first,wrong,gemini-next,gemini-third"
  }),
  ["gemini-first","gemini-next"]
));

test("failover after model not found",async()=>{
  const r=await recoverConversation({
    models:["a","b"],
    log:()=>{},
    cloud:async n=>{
      if(n==="a")throw Object.assign(Error(),{status:404});
      return "answer";
    }
  });

  assert.deepEqual(r,{reply:"answer",source:"cloud"});
});

for(const status of [402,429,401,403]){
  test("terminal "+status,async()=>{
    let count=0;

    await recoverConversation({
      models:["a","b"],
      log:()=>{},
      cloud:async()=>{
        count++;
        throw Object.assign(Error(),{status});
      }
    });

    assert.equal(count,1);
  });
}

test("stale result discarded",async()=>{
  let active=true;

  const r=await recoverConversation({
    models:["a"],
    current:()=>active,
    cloud:async()=>{
      active=false;
      return "late";
    }
  });

  assert.equal(r.source,"canceled");
});
