import test from 'node:test';
import assert from 'node:assert/strict';
import {localAnswer,localChatProfile} from '../core/serviceContinuity.js';

test('four-thread bounded default profile',()=>{
  assert.deepEqual(localChatProfile({}),{threads:4,timeoutMs:35000,keepAliveSeconds:120});
  assert.equal(localChatProfile({},{voice:true}).timeoutMs,25000);
});

test('operator settings are bounded and invalid settings fall back',()=>{
  const env={ATHENA_LOCAL_CHAT_THREADS:'8',ATHENA_LOCAL_CHAT_TIMEOUT_MS:'45000',
    ATHENA_LOCAL_VOICE_TIMEOUT_MS:'30000',ATHENA_LOCAL_CHAT_KEEP_ALIVE_SECONDS:'300'};
  assert.deepEqual(localChatProfile(env),{threads:8,timeoutMs:45000,keepAliveSeconds:300});
  assert.equal(localChatProfile(env,{voice:true}).timeoutMs,30000);
  assert.deepEqual(localChatProfile({ATHENA_LOCAL_CHAT_THREADS:'48',
    ATHENA_LOCAL_CHAT_TIMEOUT_MS:'Infinity',ATHENA_LOCAL_CHAT_KEEP_ALIVE_SECONDS:'-1'}),
    localChatProfile({}));
});

test('local request sends bounded CPU profile and preserves voice limit',async()=>{
  for(const voice of [false,true]){
    const profile=localChatProfile(process.env,{voice});
    const answer=await localAnswer('Synthetic test','',{
      voice,host:'localhost',model:'qwen2.5:1.5b',
      fetcher:async(url,request)=>{
        const body=JSON.parse(request.body);
        assert.equal(url,'http://localhost:11434/api/chat');
        assert.equal(body.options.num_thread,profile.threads);
        assert.equal(body.options.num_ctx,4096);
        assert.equal(body.options.num_predict,voice?100:350);
        assert.equal(body.keep_alive,profile.keepAliveSeconds);
        assert.equal(request.signal.aborted,false);
        return {ok:true,json:async()=>({message:{content:'ATHENA_READY'},eval_count:4,eval_duration:100000000})};
      }
    });
    assert.equal(answer,'ATHENA_READY');
  }
});
