
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

import {
  newCase,
  parseResearchCommand
} from './privateInvestigationPolicy.js';

import {
  synthesisInput,
  validateSynthesis,
  runCaseSynthesis
} from './caseSynthesisPolicy.js';

const sha=s=>
  createHash('sha256')
    .update(s)
    .digest('hex');

const c=newCase(
  'owner',
  'Example Idaho collision'
);

const excerpt=
  'The vehicle changed lanes before the collision.';

const detail=
  'A vehicle appears to move across a lane marking.';

const state=()=>({

  c:{
    ...c,
    snapshots:[{
      url:'https://isp.idaho.gov/report',
      excerpt,
      excerptHash:sha(excerpt)
    }]
  },

  entries:[{

    id:'a'.repeat(24),
    verified:false,

    report:{

      status:'provisional_unreviewed',

      sources:[{
        id:'E1',
        name:'private.mp4',
        sha256:sha('video')
      }],

      observations:[{
        id:1,
        sourceId:'E1',
        locator:'00:04',
        kind:'observed',
        detail
      }]
    }
  }],

  relations:[]
});

const command=parseResearchCommand(
  `research synthesize: ${c.id}/send-to-gemini`
);

const finding=input=>({

  kind:'possible_support',

  explanation:
    'May describe related movements; event identity unknown.',

  evidence:input.evidence.map(x=>({
    id:x.id,
    quote:x.detail
  })),

  challenges:[],

  missing:
    'Confirm date, location and original source.',

  factors:[],

  alternative:''
});

test('synthesis requires exact explicit consent; existing commands still work',()=>{

  assert.equal(
    command.action,'synthesize'
  );

  assert.throws(()=>
    parseResearchCommand(
      `research synthesize: ${c.id}`
    )
  );

  assert.throws(()=>
    parseResearchCommand(
      `research synthesize: ${c.id}/yes`
    )
  );

  assert.equal(
    parseResearchCommand(
      `research analyze: ${c.id}`
    ).action,
    'analyze'
  );
});

test('snapshot retains mixed media and strips direct filenames and URLs from model payload',()=>{

  const s=state();

  const snapshot=synthesisInput(s);

  assert.equal(
    snapshot.selected.length,2
  );

  assert.equal(
    snapshot.input.evidence[1].kind,
    'model observed'
  );

  assert.ok(
    !JSON.stringify(snapshot.input)
      .includes('private.mp4')
  );

  assert.ok(
    !JSON.stringify(snapshot.input)
      .includes('isp.idaho.gov')
  );

  assert.equal(
    synthesisInput(s).revision,
    snapshot.revision
  );

  s.entries=[];

  assert.notEqual(
    synthesisInput(s).revision,
    snapshot.revision
  );
});

test('valid citations accepted; fabricated quotes and unknown IDs rejected',()=>{

  const {input}=synthesisInput(state());

  const f=finding(input);

  assert.equal(
    validateSynthesis(
      input,{findings:[f]}
    ).length,1
  );

  assert.throws(()=>
    validateSynthesis(input,{

      findings:[{
        ...f,

        evidence:[{
          id:f.evidence[0].id,
          quote:'invented'
        },f.evidence[1]]
      }]
    })
  );

  assert.throws(()=>
    validateSynthesis(input,{

      findings:[{
        ...f,

        evidence:[{
          ...f.evidence[0],
          id:'unknown'
        },f.evidence[1]]
      }]
    })
  );
});

test('comparison rejects same-origin or repeated-text support',()=>{

  const {input}=synthesisInput(state());

  const f=finding(input);

  input.evidence[1].origin=
    input.evidence[0].origin;

  assert.throws(()=>
    validateSynthesis(
      input,{findings:[f]}
    )
  );

  input.evidence[1].origin='G2';

  input.evidence[1].digest=
    input.evidence[0].digest;

  assert.throws(()=>
    validateSynthesis(
      input,{findings:[f]}
    )
  );
});

test('conditional multifactor hypotheses require cited factors and alternative',()=>{

  const {input}=synthesisInput(state());

  const f={

    ...finding(input),

    kind:'hypothesis',

    factors:input.evidence.map(x=>({
      description:'Possible contributor',
      evidenceId:x.id
    })),

    alternative:
      'Different event or ordinary lane change.'
  };

  assert.equal(
    validateSynthesis(
      input,{findings:[f]}
    )[0].factors.length,2
  );

  assert.throws(()=>
    validateSynthesis(input,{
      findings:[{
        ...f,
        alternative:''
      }]
    })
  );

  assert.throws(()=>
    validateSynthesis(input,{

      findings:[{
        ...f,

        factors:[{
          description:'Unobserved failure',
          evidenceId:'unknown'
        }]
      }]
    })
  );
});

test('no authorization or missing case or missing evidence prevents model request',async()=>{

  let calls=0;

  const generate=async()=>{
    calls++;
    return '{}';
  };

  const load=async()=>{
    throw Error('must not load');
  };

  assert.match(
    await runCaseSynthesis({

      action:'synthesize',
      value:c.id

    },{load,generate}),

    /consent required/
  );

  assert.match(
    await runCaseSynthesis(command,{

      load:async()=>null,
      generate

    }),/Case not found/
  );

  assert.match(
    await runCaseSynthesis(command,{

      load:async()=>({
        c,entries:[],relations:[]
      }),

      generate

    }),/No retained evidence/
  );

  assert.equal(calls,0);
});

test('valid draft displays source references, does not mutate case, rejects stale or invalid response',async()=>{

  const s=state();

  const before=JSON.stringify(s);

  const generate=async input=>
    JSON.stringify({
      findings:[finding(input)]
    });

  const reply=await runCaseSynthesis(
    command,{
      load:async()=>s,
      generate
    }
  );

  assert.match(
    reply,/NOT VERIFIED FINDINGS/
  );

  assert.match(
    reply,/private\.mp4/
  );

  assert.match(
    reply,/Not saved to case or shared memory/
  );

  assert.equal(
    JSON.stringify(s),before
  );

  let reads=0;

  assert.match(
    await runCaseSynthesis(command,{

      load:async()=>
        ++reads===1
          ? s
          : {...s,entries:[]},

      generate

    }),/Draft discarded/
  );

  assert.match(
    await runCaseSynthesis(command,{

      load:async()=>s,

      generate:async()=>'{bad'

    }),/validation failed/
  );
});

test('selection and text budget remain bounded and annotations change revision',()=>{

  const s=state();

  s.entries[0].report.observations=
    Array.from({length:16},(_,i)=>({

      id:i,
      sourceId:'E1',
      locator:'00:04',
      kind:'observed',

      detail:'long text '.repeat(200)
    }));

  const a=synthesisInput(s);

  assert.equal(
    a.input.evidence.length,13
  );

  assert.equal(
    a.input.evidence[1].detail.length,
    1500
  );

  assert.equal(
    a.input.evidence[1].truncated,true
  );

  s.relations=[{
    a:a.selected[0].id,
    b:a.selected[1].id,
    label:'context_only'
  }];

  assert.notEqual(
    synthesisInput(s).revision,
    a.revision
  );
});
