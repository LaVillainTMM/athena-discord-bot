import test from 'node:test';
import assert from 'node:assert/strict';

import {
  circuit,
  failureCode,
  boundedQueue,
  transcribeAudio,
  validTranscript,
  synthesizeSpeech,
  localAnswer,
  localChatURL,
  audioClipper,
  continuityQuestion,
  continuityStatus
} from '../core/serviceContinuity.js';

const quota=()=>Object.assign(
  Error('no credits remaining'),
  {status:429}
);

test('quota pauses cloud for one hour; transient 429 for one minute',async()=>{

  let now=1,calls=0;

  const gate=circuit('test',{
    now:()=>now,
    log:()=>{}
  });

  await assert.rejects(
    gate.run(async()=>{
      calls++;
      throw quota();
    })
  );

  assert.equal(gate.available(),false);

  await assert.rejects(
    gate.run(async()=>{calls++}),
    /cooldown/
  );

  assert.equal(calls,1);

  now+=3600000;

  assert.equal(gate.available(),true);

  await assert.rejects(
    gate.run(async()=>{
      throw Object.assign(
        Error('rate'),{status:429}
      );
    })
  );

  now+=60000;

  assert.equal(gate.available(),true);

  assert.equal(
    failureCode({status:402}),
    'billing'
  );
});

test('cloud quota immediately routes same clip to local transcript',async()=>{

  const gate=circuit('test',{log:()=>{}});

  let cloudCalls=0;

  const deps={

    cloud:async()=>{
      cloudCalls++;
      throw quota();
    },

    local:async p=>{
      assert.equal(p,'clip.mp3');
      return "Athena, what's something new you've learned today?";
    },

    localConfigured:true,

    cloudGate:gate,

    mode:'cloud-first'
  };

  for(let i=0;i<2;i++)

    assert.equal(
      (await transcribeAudio('clip.mp3',deps)).engine,
      'local'
    );

  assert.equal(cloudCalls,1);
});

test('local first, local only, empty recognition and outage distinguished',async()=>{

  let cloudCalls=0;

  const cloud=async()=>{
    cloudCalls++;
    return 'hello';
  };

  const deps={
    cloud,
    local:async()=>'',
    localConfigured:true
  };

  assert.equal(

    (await transcribeAudio('x',{
      ...deps,mode:'local-only'
    })).status,

    'no_speech'
  );

  assert.equal(cloudCalls,0);

  assert.equal(

    (await transcribeAudio('x',{
      ...deps,mode:'local-first'
    })).text,

    'hello'
  );

  assert.equal(

    (await transcribeAudio('x',{

      cloud:async()=>{throw quota()},

      cloudGate:circuit('x',{log:()=>{}}),

      localConfigured:false,

      mode:'cloud-first'

    })).status,

    'unavailable'
  );

  assert.equal(
    validTranscript('you you you'),
    null
  );
});

test('stale session prevents late transcript dispatch',async()=>{

  let current=true;

  const r=await transcribeAudio('x',{

    mode:'local-only',

    localConfigured:true,

    local:async()=>{
      current=false;
      return 'Athena hello';
    },

    current:()=>current
  });

  assert.equal(r.status,'stale');

  assert.equal(r.text,null);
});

test('bounded local work is FIFO and drops stale waiting jobs',async()=>{

  let release,now=0;

  const q=boundedQueue({
    limit:2,maxAge:10,now:()=>now
  });

  const a=q(()=>new Promise(r=>release=r));

  await Promise.resolve();

  const b=q(async()=>{
    throw Error('must not run');
  });

  assert.equal(
    (await q(async()=>{})).status,
    'busy'
  );

  now=10;

  release('first');

  assert.equal(
    (await a).value,
    'first'
  );

  assert.equal(
    (await b).status,
    'stale'
  );
});

test('Azure failure switches to local speech',async()=>{

  let cloudCalls=0,localCalls=0;

  const gate=circuit('tts',{log:()=>{}});

  const deps={

    cloud:async()=>{
      cloudCalls++;
      throw Object.assign(
        Error('payment'),
        {status:402}
      );
    },

    local:async()=>{
      localCalls++;
    },

    enabled:true,

    gate
  };

  assert.equal(

    await synthesizeSpeech('hello','x',{
      ...deps,localFirst:false
    }),

    'local'
  );

  assert.equal(

    await synthesizeSpeech('hello','x',{
      ...deps,localFirst:true
    }),

    'local'
  );

  assert.equal(cloudCalls,1);

  assert.equal(localCalls,2);
});

test('long audio is segmented and final clip is emitted',()=>{

  const got=[];

  let now=0;

  const c=audioClipper(

    p=>got.push(p.map(b=>b[0])),

    {
      limit:3,
      now:()=>now,
      maxMs:10
    }
  );

  for(let i=1;i<=4;i++)
    c.push(Buffer.from([i]));

  now=11;

  c.push(Buffer.from([5]));

  c.flush();

  assert.deepEqual(
    got,
    [[1,2,3],[4],[5]]
  );

  c.push(Buffer.from([6]));

  c.discard();

  c.flush();

  assert.equal(got.length,3);
});

test('service status is deterministic',()=>{

  assert.equal(

    continuityQuestion(
      'Athena, voice service status?'
    ),

    true
  );

  assert.equal(

    continuityQuestion(
      'What is the status of my account?'
    ),

    false
  );

  assert.match(
    continuityStatus(),
    /Configuration does not prove provider health/
  );
});

test('local chat requires private endpoint and explicit local model',async()=>{

  assert.equal(
    localChatURL('evil.test'),
    null
  );

  assert.equal(
    localChatURL('http://127.0.0.1'),
    null
  );

  assert.equal(

    localChatURL(
      'athena-local-ai.railway.internal'
    ),

    'http://athena-local-ai.railway.internal:11434/api/chat'
  );

  let calls=0;

  const fetcher=async(url,options)=>{

    calls++;

    assert.equal(
      options.redirect,
      'error'
    );

    const data=JSON.parse(options.body);

    assert.equal(data.stream,false);

    assert.equal(

      JSON.parse(
        data.messages[1].content
      ).question,

      'What is two plus two?'
    );

    assert.equal(data.tools,undefined);

    return {

      ok:true,

      json:async()=>({
        message:{content:'Four.'}
      })
    };
  };

  assert.equal(

    await localAnswer('x','',{

      host:'evil.test',

      model:'qwen2.5:1.5b',

      fetcher
    }),

    null
  );

  assert.equal(

    await localAnswer('x','',{

      host:'localhost',

      model:'cloud:latest',

      fetcher
    }),

    null
  );

  assert.equal(

    await localAnswer('What is two plus two?','',{

      host:'localhost',

      model:'qwen2.5:1.5b',

      fetcher
    }),

    'Four.'
  );

  assert.equal(calls,1);
});
