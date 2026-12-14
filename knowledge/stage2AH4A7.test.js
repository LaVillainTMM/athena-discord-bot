import test from 'node:test';
import assert from 'node:assert/strict';

import {
  publicationFact,
  validPublication
} from './publicPublicationPolicy.js';

import {
  saveVerification,
  timelineCore
} from './verificationTimeline.js';

import {recentLearning} from './recentLearning.js';

import {compareRegistryCandidates} from './registryComparison.js';

const now=Date.parse('2026-12-14T20:00:00Z');
const doi='10.1234/example';

function fact(t,title='Example study'){

  return publicationFact(doi,{

    status:'ok',

    'message-type':'work',

    message:{

      DOI:doi,
      title:[title],
      publisher:'Example Press',

      issued:{
        'date-parts':[[2020]]
      }
    }
  },t);
}

function store(initial){

  let value=initial;

  return {

    get value(){
      return value;
    },

    runTransaction:async fn=>fn({

      get:async()=>({
        exists:value!==undefined,
        data:()=>value
      }),

      set:(_,v)=>{
        value=v;
      }
    })
  };
}

const validate=(saved,t)=>validPublication(doi,saved,t);

const write=(db,f)=>saveVerification(db,{},f,validate);

test('first verification survives repeat checks and changed metadata',async()=>{

  const db=store();

  assert.equal(
    (await write(db,fact(now-2000))).firstVerifiedAt,
    now-2000
  );

  const updated=await write(db,fact(now,'Corrected title'));

  assert.equal(updated.firstVerifiedAt,now-2000);
  assert.equal(updated.checkedAt,now);
  assert.equal(updated.facts.title,'Corrected title');

  assert.equal(validate(updated,now),updated);
});

test('legacy record never assigned a fabricated first date',async()=>{

  const db=store(fact(now-2000));

  assert.equal(
    (await write(db,fact(now))).firstVerifiedAt,
    null
  );

  assert.equal(
    (await write(db,fact(now+1))).firstVerifiedAt,
    null
  );
});

test('out of order verification cannot overwrite current record',async()=>{

  const db=store();

  const saved=await write(db,fact(now));

  assert.deepEqual(
    await write(db,fact(now-1000,'Old')),
    saved
  );

  assert.deepEqual(db.value,saved);
});

test('invalid timeline or metadata rejected',()=>{

  for(const firstVerifiedAt of [now+1,-1,'today']){

    assert.equal(
      timelineCore({...fact(now),firstVerifiedAt}),
      null
    );
  }

  assert.equal(
    validate({...fact(now),firstVerifiedAt:now,extra:true},now),
    null
  );

  assert.equal(
    validate({
      ...fact(now),
      facts:{
        ...fact(now).facts,
        title:'tampered'
      }
    },now),
    null
  );
});

function queryDb(rows){

  return {

    collection(name){

      let field;

      const q={

        where(k){
          field=k;
          return q;
        },

        orderBy(){
          return q;
        },

        limit(){
          return q;
        },

        get:async()=>({

          docs:(
            name==='athena_verified_publication_metadata'
              ?(rows[field]||[])
              :[]
          ).map(r=>({data:()=>r}))
        })
      };

      return q;
    }
  };
}

test('new record outside latest rechecks is preferred',async()=>{

  const recent={
    ...fact(now-100,'Rechecked title'),
    firstVerifiedAt:now-86400000
  };

  const first={
    ...fact(now-1000,'Newly recorded title'),
    firstVerifiedAt:now-2000
  };

  const reply=await recentLearning(

    queryDb({
      checkedAt:[recent],
      firstVerifiedAt:[first]
    }),

    {now}
  );

  assert.match(reply,/Newly recorded title/);

  assert.match(
    reply,
    /first recorded verification of this identifier was today/
  );

  assert.doesNotMatch(reply,/Rechecked title/);
});

test('legacy and old first-verification dates remain distinct',async()=>{

  const legacy=await recentLearning(

    queryDb({
      checkedAt:[fact(now-1000)]
    }),

    {now}
  );

  assert.match(
    legacy,
    /cannot tell whether this was my first discovery/
  );

  const old=await recentLearning(

    queryDb({

      checkedAt:[{
        ...fact(now-1000),
        firstVerifiedAt:now-86400000
      }]
    }),

    {now}
  );

  assert.match(old,/today was a recheck/);
});

const cross={

  provider:'crossref',

  doi,

  url:'https://doi.org/'+doi,

  title:'Example study',

  publishedYear:2020
};

const med={

  ...cross,

  provider:'pubmed',

  registryRecordId:'123456'
};

test('registry comparison accepts exact DOI title year agreement only',()=>{

  const r=compareRegistryCandidates([

    cross,

    {
      ...med,
      title:'Example study.'
    }

  ],now)[0];

  assert.equal(r.status,'registry_agreement');

  assert.equal(
    r.pubmed.source,
    'https://pubmed.ncbi.nlm.nih.gov/123456/'
  );

  assert.equal(r.articleClaimsVerified,false);

  assert.equal(r.independentStudies,false);

  assert.equal(r.sharedClaimPromotion,false);
});

test('registry disagreements, unrelated identifiers and ambiguous matches never promote claims',()=>{

  assert.equal(

    compareRegistryCandidates([
      cross,
      {...med,publishedYear:2021}
    ],now)[0].status,

    'registry_discrepancy'
  );

  assert.equal(

    compareRegistryCandidates([
      cross,
      {...med,title:'Different'}
    ],now)[0].status,

    'registry_discrepancy'
  );

  for(const rows of [

    [cross,cross],

    [cross,med,med],

    [cross,{...med,registryRecordId:'invalid'}],

    [cross,{...med,doi:'10.1234/other'}]

  ]){

    assert.deepEqual(
      compareRegistryCandidates(rows,now),
      []
    );
  }
});
