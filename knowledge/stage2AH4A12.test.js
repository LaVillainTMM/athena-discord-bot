import test from 'node:test';
import assert from 'node:assert/strict';

import {createSttWorker} from '../core/localSpeechWorker.js';

import {
  transcribeAudio,
  circuit
} from '../core/serviceContinuity.js';

const fake=`

const rl=require('node:readline').createInterface({
  input:process.stdin
});

let n=0;

console.log(JSON.stringify({ready:true}));

rl.on('line',l=>{

  const r=JSON.parse(l);

  console.log(JSON.stringify({
    id:r.id,
    text:String(++n)
  }));
});
`;

const make=(code=fake,opts={})=>createSttWorker(

  process.execPath,

  ['-e',code],

  {

    startupMs:3000,

    inferenceMs:3000,

    retryMs:0,

    ...opts
  }
);

test('persistent worker loads once and handles consecutive audio clips',async()=>{

  const w=make();

  try{

    await Promise.all([
      w.start(),
      w.start()
    ]);

    assert.equal(w.status(),'loaded');

    assert.equal(
      await w.transcribe('a.mp3'),
      '1'
    );

    assert.equal(
      await w.transcribe('b.mp3'),
      '2'
    );

  }finally{

    w.close();
  }

  assert.equal(w.status(),'closed');

  await assert.rejects(
    w.start(),
    /STT_CLOSED/
  );
});

test('worker timeout kills child and permits a clean restart',async()=>{

  const w=make(

    `console.log('{"ready":true}');process.stdin.resume();`,

    {inferenceMs:40}
  );

  try{

    await assert.rejects(
      w.transcribe('a'),
      /STT_INFERENCE_TIMEOUT/
    );

    assert.equal(
      w.status(),
      'not_started'
    );

    await w.start();

    assert.equal(
      w.status(),
      'loaded'
    );

  }finally{

    w.close();
  }
});

test('malformed protocol fails closed without returning transcript',async()=>{

  const w=make(

    `console.log('{"ready":true}');process.stdin.on('data',()=>console.log('bad'));`
  );

  try{

    await assert.rejects(
      w.transcribe('a'),
      /STT_PROTOCOL/
    );

  }finally{

    w.close();
  }
});

test('stale request never starts the child',async()=>{

  const w=make();

  try{

    await assert.rejects(
      w.transcribe('a',()=>false),
      /STT_STALE/
    );

    assert.equal(
      w.status(),
      'not_started'
    );

  }finally{

    w.close();
  }
});

test('billing without configured local recognition is explicit',async()=>{

  const r=await transcribeAudio('a',{

    mode:'cloud-first',

    localConfigured:false,

    cloudGate:circuit('test',{
      log:()=>{}
    }),

    cloud:async()=>{

      throw Object.assign(
        Error('quota'),
        {status:402}
      );
    }
  });

  assert.equal(
    r.status,
    'unavailable'
  );

  assert.deepEqual(
    r.failures,
    ['billing','local_not_configured']
  );
});
