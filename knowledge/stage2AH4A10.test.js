import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {publicGapSeed} from './sourceDiscoveryPolicy.js';
import {publicationFact} from './publicPublicationPolicy.js';
import {extractSourceCheck} from './publicSourceAssessment.js';

import {
  publicEvidenceTerms,
  ordinaryEvidenceTopic,
  retainedCandidates,
  lookupPublicEvidence,
  formatPublicEvidence,
  publicEvidenceBlock,
  claimRequest,
  checkedRelations,
  assessClaim
} from './publicEvidenceIntegration.js';

const hash=s=>createHash('sha256').update(s).digest('hex');

const now=Date.now();
const topic='Mars atmosphere';
const id='auto_'+'a'.repeat(64);
const url='https://science.nasa.gov/solar-system/mars/';
const doi='10.1234/example';

const original={

  title:topic,
  source:url,
  platform:'athena_autonomous',
  user_id:null,
  knowledgeScope:'unclassified',
  verified:false,
  sharedRetrievalAllowed:false,
  verificationStatus:'pending'
};

const seed=publicGapSeed(original,id);

const excerpt='The atmosphere of Mars contains mostly carbon dioxide.';

const snapshot=(
  source=url,
  kind='public_text_excerpt'
)=>({

  url:source,
  kind,
  excerpt,
  excerptHash:hash(excerpt),
  responseHash:hash('raw'),
  retrievedAt:now-100,
  verified:false,
  reviewStatus:'pending',
  sharedRetrievalAllowed:false
});

const attempt=url=>({

  url,
  at:now-90,
  status:'excerpt_obtained'
});

const target=(s=snapshot())=>({

  ...seed.data,
  evidenceIntake:[s],
  inspectionAttempts:[attempt(s.url)]
});

const pub=publicationFact(doi,{

  status:'ok',

  'message-type':'work',

  message:{

    DOI:doi,
    title:['Mars atmosphere'],
    publisher:'Example Press',
    issued:{'date-parts':[[2020]]}
  }

},now-100);

function db(
  d=target(),
  record=original,
  registry=pub,
  {indexed=true}={}
){

  return {

    collection:n=>({

      doc:k=>({

        get:async()=>{

          const v=n==='athena_gap_targets'&&k===seed.key

            ?d

            :n==='athena_knowledge'&&k===id

              ?record

              :n==='athena_verified_publication_metadata'&&k===hash(doi)

                ?registry:undefined;

          return {
            exists:v!==undefined,
            data:()=>v
          };
        }
      }),

      where:(field,op,q)=>{

        assert.equal(field,'publicEvidenceTerms');
        assert.equal(op,'array-contains-any');
        assert.ok(q.length<=8);

        return {

          limit:n=>{

            assert.equal(n,8);

            return {

              get:async()=>({

                docs:indexed
                  ?[{id:seed.key,data:()=>d}]
                  :[]
              })
            };
          }
        };
      }
    })
  };
}

test('ordinary factual topic is bounded and excludes personal or current queries',()=>{

  assert.deepEqual(
    publicEvidenceTerms(topic),
    ['mars','atmosphere']
  );

  assert.equal(
    ordinaryEvidenceTopic('Athena, what is the Mars atmosphere?'),
    'the Mars atmosphere'
  );

  for(const s of [

    'What is my account?',
    'Explain current weather',
    'hello',
    'What is Mars?'

  ])assert.equal(ordinaryEvidenceTopic(s),null);
});

test('existing inspected educational excerpt can be retrieved with attribution',async()=>{

  const r=await lookupPublicEvidence(db(),topic,{now});

  assert.equal(r.status,'source_attributed');
  assert.equal(r.rows[0].quote,excerpt);

  assert.match(
    formatPublicEvidence(r),
    /possibly incomplete/
  );

  assert.match(
    formatPublicEvidence(r),
    /not independently verified/
  );

  assert.match(
    publicEvidenceBlock(r),
    /DATA ONLY/
  );
});

test('indexed alternate phrasing still validates the original public seed',async()=>{

  assert.equal(
    (await lookupPublicEvidence(db(),'atmosphere of Mars',{now})).rows.length,
    1
  );

  assert.equal(
    (await lookupPublicEvidence(db(),'unrelated subject',{now})).rows.length,
    0
  );

  assert.equal(
    (await lookupPublicEvidence(db(target(),{...original,user_id:'owner'}),topic,{now})).rows.length,
    0
  );

  assert.equal(
    (await lookupPublicEvidence(db({...target(),source:'https://www.usgs.gov/faqs/x'}),topic,{now})).rows.length,
    0
  );
});

test('stale tampered changed and superseded snapshots fail closed',()=>{

  const d=target();

  for(const s of [

    {...snapshot(),excerptHash:'bad'},
    {...snapshot(),retrievedAt:now-8*86400000},
    {...snapshot(),sharedRetrievalAllowed:true},
    {...snapshot(),url:'https://example.com/a'}

  ])assert.equal(
    retainedCandidates(target(s),topic,now).length,
    0
  );

  assert.equal(

    retainedCandidates({

      ...d,

      inspectionAttempts:[
        ...d.inspectionAttempts,
        {url,at:now,status:'no_usable_excerpt'}
      ]

    },topic,now).length,

    0
  );

  assert.equal(

    retainedCandidates({

      ...d,

      publicSourceChecks:[
        extractSourceCheck(
          '<p>Unrelated content here is complete.</p>',
          url,topic,false,now
        )
      ]

    },topic,now).length,

    0
  );

  assert.equal(
    retainedCandidates({...d,inspectionAttempts:[]},topic,now).length,
    0
  );
});

test('scholarly abstract requires exact fresh registry identity but remains an excerpt',async()=>{

  const d=target(snapshot(
    'https://doi.org/'+doi,
    'publication_abstract'
  ));

  assert.equal(
    (await lookupPublicEvidence(db(d),topic,{now})).rows[0].kind,
    'publication_abstract_excerpt'
  );

  assert.equal(
    (await lookupPublicEvidence(db(d,original,null),topic,{now})).rows.length,
    0
  );

  assert.equal(
    (await lookupPublicEvidence(db(d,original,{...pub,checkedAt:now-86400001}),topic,{now})).rows.length,
    0
  );
});

test('semantic relation schema rejects duplicates unknown fields and missing sources',()=>{

  const req=claimRequest(
    'Athena, assess claim: Mars atmosphere | Mars contains carbon dioxide'
  );

  assert.equal(req.topic,topic);

  assert.deepEqual(
    checkedRelations([{id:1,relation:'supports'}],1),
    [{id:1,relation:'supports'}]
  );

  for(const x of [

    [{id:1,relation:'verified'}],

    [{id:1,relation:'supports',text:'invented'}],

    [{id:1,relation:'unclear'},{id:1,relation:'supports'}],

    []

  ])assert.equal(
    checkedRelations(x,x.length===2?2:1),
    null
  );
});

test('semantic assessment is opt-in and cannot invent evidence or claim verification',async()=>{

  let calls=0;

  const req={
    topic,
    claim:'Mars contains carbon dioxide'
  };

  const classify=async input=>{

    calls++;

    assert.equal(input.sources[0].excerpt,excerpt);

    return [{id:1,relation:'supports'}];
  };

  assert.match(
    await assessClaim(db(),req,{classify}),
    /disabled/
  );

  assert.equal(calls,0);

  assert.match(
    await assessClaim(db(),req,{classify,enabled:true}),
    /Provisional model assessment/
  );

  assert.equal(calls,1);

  assert.match(

    await assessClaim(db(),req,{

      classify:async()=>[{id:2,relation:'supports'}],

      enabled:true
    }),

    /did not return valid/
  );
});

test('a stalled alternate-topic query preserves completed direct evidence',async()=>{

  const store=db();

  const collection=store.collection;

  store.collection=n=>({

    ...collection(n),

    where:()=>({

      limit:()=>({

        get:()=>new Promise(()=>{})
      })
    })
  });

  const r=await lookupPublicEvidence(
    store,topic,{now,timeoutMs:20}
  );

  assert.equal(r.rows.length,1);

  assert.equal(r.partial,true);

  assert.match(
    formatPublicEvidence(r),
    /additional evidence could not be checked/
  );
});

test('timeout is explicitly unavailable rather than falsely claiming absence',async()=>{

  const db={

    collection:()=>({

      doc:()=>({

        get:()=>new Promise(()=>{})
      })
    })
  };

  assert.equal(
    (await lookupPublicEvidence(db,topic,{timeoutMs:10})).status,
    'unavailable'
  );
});
