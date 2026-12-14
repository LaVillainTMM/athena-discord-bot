import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

import {
  metadataLead,
  classifyPublicMetadata,
  METADATA_CHECK_LIMIT
} from './publicMetadataClassification.js';

import {
  publicationFact
} from './publicPublicationPolicy.js';

const now=1797259800000;

const doi='10.1234/example';

const fact=publicationFact(doi,{

  status:'ok',

  'message-type':'work',

  message:{

    DOI:doi,

    title:['Example study'],

    publisher:'Example Press',

    issued:{
      'date-parts':[[2020]]
    }
  }

},now-1000);

const record={

  platform:'athena_autonomous',

  user_id:null,

  source:'https://doi.org/'+doi,

  title:'Example study',

  content:'Publication metadata (not verified claims): Example study\nPublisher: Example Press\nYear: 2020'
};

function db(saved=fact){

  let reads=0;

  return {

    get reads(){
      return reads;
    },

    collection(name){

      assert.equal(
        name,
        'athena_verified_publication_metadata'
      );

      return {

        doc(id){

          assert.equal(
            id,
            createHash('sha256')
              .update(doi).digest('hex')
          );

          return {

            get:async()=>{

              reads++;

              return {
                data:()=>saved
              };
            }
          };
        }
      };
    }
  };
}

test('exact public metadata can be classified locally despite missing scope',async()=>{

  const original=structuredClone(record);

  const store=db();

  assert.equal(
    metadataLead(record),
    doi
  );

  const r=await classifyPublicMetadata(
    record,store,now
  );

  assert.equal(
    r.status,
    'source_metadata_confirmed'
  );

  assert.equal(
    r.originalRecordAuthorized,
    false
  );

  assert.equal(
    r.articleClaimsVerified,
    false
  );

  assert.equal(store.reads,1);

  assert.deepEqual(record,original);
});

test('private user associated and unknown provenance never trigger lookup',async()=>{

  const store=db();

  for(const change of [

    {platform:undefined},

    {platform:'discord'},

    {user_id:undefined},

    {user_id:'user'},

    {knowledgeScope:'private'},

    {knowledgeScope:'restricted'},

    {knowledgeScope:'unknown'},

    {ownerId:'user'},

    {discord_user_id:'user'},

    {sourceUserId:'user'},

    {sharedRetrievalAllowed:true},

    {verified:true}
  ]){

    assert.equal(

      (await classifyPublicMetadata(
        {...record,...change},
        store,
        now
      )).status,

      'ineligible'
    );
  }

  assert.equal(store.reads,0);
});

test('wrong title publisher year or appended claims cannot be confirmed',async()=>{

  for(const change of [

    {title:'Different'},

    {
      content:record.content.replace(
        'Example Press','Other Press'
      )
    },

    {
      content:record.content.replace(
        '2020','2021'
      )
    },

    {
      content:record.content+
        '\nThis proves a claim.'
    }
  ]){

    assert.notEqual(

      (await classifyPublicMetadata(
        {...record,...change},
        db(),
        now
      )).status,

      'source_metadata_confirmed'
    );
  }
});

test('only exact DOI links and matching acquisition hashes eligible',()=>{

  for(const change of [

    {
      source:record.source+'?secret=x'
    },

    {
      source:record.source+'#fragment'
    },

    {
      source:'https://doi.org.evil.test/'+doi
    },

    {
      sourceKey:'different'
    },

    {
      contentHash:'bad'
    }

  ]){

    assert.equal(
      metadataLead({
        ...record,...change
      }),
      null
    );
  }

  assert.equal(

    metadataLead({

      ...record,

      contentHash:createHash('sha256')
        .update(record.content)
        .digest('hex')
    }),

    doi
  );
});

test('expired missing altered or unavailable cache never confirms metadata',async()=>{

  for(const saved of [

    null,

    {
      ...fact,
      checkedAt:now-86400001
    },

    {
      ...fact,
      facts:{
        ...fact.facts,
        title:'Fake'
      }
    }
  ]){

    assert.equal(

      (await classifyPublicMetadata(
        record,
        db(saved),
        now
      )).status,

      'not_confirmed'
    );
  }

  assert.equal(

    (await classifyPublicMetadata(

      record,

      {
        collection(){
          throw Error('offline');
        }
      },

      now

    )).status,

    'unavailable'
  );
});

test('inventory uses bounded local checks and retains original distribution gates',()=>{

  const s=readFileSync(
    new URL(
      '../lib/knowledgeGapAnalyzer.js',
      import.meta.url
    ),
    'utf8'
  );

  assert.equal(
    METADATA_CHECK_LIMIT,
    25
  );

  assert.ok(
    s.includes(
      'metadataChecks < METADATA_CHECK_LIMIT'
    )
  );

  assert.ok(
    s.includes(
      'metadataOnlyIds.push(doc.id);'
    )
  );

  assert.ok(
    s.includes(
      'registry_fields_only_original_not_authorized'
    )
  );

  assert.ok(
    s.includes(
      'collectAuthorizedGapSample(ids, verifyKnowledgeDistribution)'
    )
  );

  assert.ok(
    s.includes(
      'gapPrivacyExclusion(record) || record.platform !== "athena_autonomous"'
    )
  );
});
