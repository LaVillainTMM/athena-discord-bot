
import test from 'node:test';
import assert from 'node:assert/strict';

import {createHash} from 'node:crypto';

import {
  parseResearchCommand,
  newCase
} from './privateInvestigationPolicy.js';

import {
  comparisonItems,
  candidatePairs,
  compareCase,
  liveRelations
} from './caseComparisonPolicy.js';

const sha=s=>
  createHash('sha256').update(s).digest('hex');

const c=newCase(
  'owner',
  'Idaho collision'
);

const text=
  'Idaho vehicle changed lanes before losing control.';

const web={
  url:'https://isp.idaho.gov/report',
  excerpt:text,
  excerptHash:sha(text)
};

const state={
  ...c,
  snapshots:[
    web,
    {...web,excerptHash:'bad'}
  ]
};

const media={

  id:'a'.repeat(24),
  verified:false,

  report:{

    status:'provisional_unreviewed',

    sources:[{
      id:'E1',
      name:'clip.mp4',
      sha256:sha('clip')
    }],

    observations:[{
      id:1,
      sourceId:'E1',
      locator:'00:04',
      kind:'observed',

      detail:
        'Idaho vehicle changed lanes and appeared to lose control.'
    }]
  }
};

const command=(action,suffix='')=>
  parseResearchCommand(
    `research ${action}: ${c.id}${suffix}`
  );

test('comparison includes validated excerpt and provisional media with stable references',()=>{

  const items=comparisonItems(
    state,[media]
  );

  assert.equal(items.length,2);

  assert.equal(
    items[1].kind,
    'model observed'
  );

  assert.deepEqual(
    comparisonItems(state,[media]),
    items
  );

  assert.equal(
    candidatePairs(items).length,
    1
  );

  assert.match(
    compareCase(
      state,[media],[],
      command('compare')
    ).reply,
    /do not prove independent origin/
  );
});

test('same source and identical wording are not candidate corroboration',()=>{

  const [a,b]=comparisonItems(
    state,[media]
  );

  assert.equal(
    candidatePairs([
      a,{...b,origin:a.origin}
    ]).length,
    0
  );

  assert.equal(
    candidatePairs([
      a,{...b,digest:a.digest}
    ]).length,
    0
  );
});

test('relationship labels require distinct current references and stay provisional',()=>{

  const [a,b]=comparisonItems(
    state,[media]
  );

  const result=compareCase(
    state,[media],[],

    command(
      'relate',
      `/${a.id}/${b.id}/possible_cause`
    ),

    123
  );

  assert.deepEqual(
    result.relations,
    [{
      a:a.id,
      b:b.id,
      label:'possible_cause',
      updatedAt:123
    }]
  );

  assert.match(
    result.reply,
    /provisional/
  );

  assert.ok(
    !compareCase(
      state,[],
      result.relations,
      command('compare')
    ).reply.includes(
      a.id+' / '+b.id+': possible_cause'
    )
  );

  assert.deepEqual(
    liveRelations(
      comparisonItems(state,[]),
      result.relations
    ),
    []
  );

  assert.equal(
    compareCase(
      state,[media],[],
      command(
        'relate',
        `/${a.id}/${a.id}/possible_support`
      )
    ).relations,
    undefined
  );

  const removed=compareCase(
    state,[media],
    result.relations,

    command(
      'unlink',
      `/${b.id}/${a.id}`
    )
  );

  assert.deepEqual(
    removed.relations,
    []
  );
});

test('malformed commands rejected; item references paginated',()=>{

  assert.throws(
    ()=>command('items','/0')
  );

  assert.throws(
    ()=>command('relate','/bad')
  );

  assert.throws(
    ()=>command(
      'relate',
      `/${'b'.repeat(24)}/${'c'.repeat(24)}/verified`
    )
  );

  assert.match(
    compareCase(
      state,[media],[],
      command('items','/1')
    ).reply,
    /clip.mp4/
  );

  assert.match(
    compareCase(
      state,[media],[],
      command('items','/2')
    ).reply,
    /Page unavailable/
  );
});
