
import test from 'node:test';
import assert from 'node:assert/strict';

import {createHash} from 'node:crypto';

import {
  newCase,
  parseResearchCommand
} from './privateInvestigationPolicy.js';

import {
  synthesisInput,
  runCaseSynthesis
} from './caseSynthesisPolicy.js';

import {
  retainSynthesis,
  historyCommand,
  MAX_HISTORY
} from './caseHistoryPolicy.js';

const detail=
  'The record describes a lane change.';

const state=()=>({

  c:{

    ...newCase(
      'owner',
      'Example collision'
    ),

    snapshots:[{

      url:'https://isp.idaho.gov/report',

      excerpt:detail,

      excerptHash:createHash('sha256')
        .update(detail)
        .digest('hex')
    }]
  },

  entries:[],

  relations:[]
});

const findings=s=>[{

  kind:'context_only',

  explanation:
    'Reported movement, event identity uncertain.',

  evidence:[{

    id:synthesisInput(s)
      .input.evidence[0].id,

    quote:detail
  }],

  challenges:[],

  missing:'Original report.',

  factors:[],

  alternative:''
}];

const cmd=(s,action,suffix='')=>
  parseResearchCommand(
    `research ${action}: ${s.c.id}${suffix}`
  );

test('retention and review commands require explicit valid syntax',()=>{

  const s=state();

  assert.equal(
    cmd(
      s,'synthesize',
      '/send-to-gemini-and-retain'
    ).action,
    'synthesize'
  );

  assert.throws(()=>
    cmd(s,'synthesize','/retain')
  );

  assert.throws(()=>
    cmd(
      s,'synthesis-review',
      `/${'a'.repeat(24)}/1/verified`
    )
  );

  assert.throws(()=>
    cmd(s,'synthesis-delete','/bad')
  );
});

test('retention validates quotes, deduplicates, caps, stays private',()=>{

  const s=state();

  const rev=synthesisInput(s).revision;

  const f=findings(s);

  const r=retainSynthesis(
    s,[],rev,f,100
  );

  assert.equal(r.status,'retained');

  assert.equal(
    r.history[0].verified,false
  );

  assert.equal(
    r.history[0].sharedRetrievalAllowed,
    false
  );

  assert.equal(
    retainSynthesis(
      s,r.history,rev,f
    ).history.length,
    1
  );

  assert.equal(
    retainSynthesis(
      s,

      Array.from(
        {length:MAX_HISTORY},
        (_,i)=>({id:String(i)})
      ),

      rev,f
    ).status,
    'full'
  );

  assert.throws(()=>
    retainSynthesis(s,[],rev,[{

      ...f[0],

      evidence:[{

        ...f[0].evidence[0],

        quote:'invented'
      }]
    }])
  );
});

test('current draft review is provisional; stale content withheld and deletable',()=>{

  const s=state();

  const r=retainSynthesis(
    s,[],
    synthesisInput(s).revision,
    findings(s)
  );

  const review=historyCommand(

    s,r.history,

    cmd(
      s,'synthesis-review',
      `/${r.id}/1/disputed`
    ),

    100
  );

  assert.equal(
    review.history[0].reviews[1].label,
    'disputed'
  );

  assert.match(
    historyCommand(

      s,review.history,

      cmd(
        s,'synthesis-read',
        `/${r.id}`
      )

    ).reply,

    /Finding 1: disputed/
  );

  s.c.snapshots=[];

  assert.match(
    historyCommand(

      s,review.history,

      cmd(
        s,'synthesis-read',
        `/${r.id}`
      )

    ).reply,

    /Stale draft/
  );

  assert.match(
    historyCommand(

      s,review.history,

      cmd(s,'synthesis-history')

    ).reply,

    /stale/
  );

  assert.equal(
    historyCommand(

      s,review.history,

      cmd(
        s,'synthesis-review',
        `/${r.id}/1/rejected`
      )

    ).history,

    undefined
  );

  assert.deepEqual(
    historyCommand(

      s,review.history,

      cmd(
        s,'synthesis-delete',
        `/${r.id}`
      )

    ).history,

    []
  );

  assert.equal(
    retainSynthesis(
      s,[],
      r.history[0].revision,[]

    ).status,

    'stale'
  );
});

test('only explicit retention calls persistence; stale transaction rejects draft',async()=>{

  const s=state();

  let calls=0;

  const deps={

    load:async()=>s,

    generate:async()=>
      JSON.stringify({
        findings:findings(s)
      }),

    persist:async(id,rev,f)=>{

      calls++;

      assert.equal(id,s.c.id);

      return retainSynthesis(
        s,[],rev,f
      );
    }
  };

  assert.match(
    await runCaseSynthesis(

      cmd(
        s,'synthesize',
        '/send-to-gemini'
      ),

      deps

    ),

    /Not saved/
  );

  assert.equal(calls,0);

  assert.match(
    await runCaseSynthesis(

      cmd(
        s,'synthesize',
        '/send-to-gemini-and-retain'
      ),

      deps

    ),

    /Retained private draft/
  );

  assert.equal(calls,1);

  assert.match(
    await runCaseSynthesis(

      cmd(
        s,'synthesize',
        '/send-to-gemini-and-retain'
      ),

      {

        ...deps,

        persist:async()=>
          ({status:'stale'})
      }

    ),

    /Draft discarded/
  );
});

test('uncertain archive write never claims success or absence',async()=>{

  const s=state();

  assert.match(
    await runCaseSynthesis(

      cmd(
        s,'synthesize',
        '/send-to-gemini-and-retain'
      ),

      {

        load:async()=>s,

        generate:async()=>
          JSON.stringify({
            findings:findings(s)
          }),

        persist:async()=>{
          throw Error('connection lost');
        }
      }

    ),

    /retention not confirmed/
  );
});
