import test from 'node:test';
import assert from 'node:assert/strict';

import {
  recentLearning
} from './recentLearning.js';

import {
  publicationFact
} from './publicPublicationPolicy.js';

const now=Date.parse(
  '2026-12-14T06:00:00Z'
);

const doi='10.1234/example';

const pub=publicationFact(doi,{
  status:'ok',
  'message-type':'work',
  message:{
    DOI:doi,
    title:['Test publication'],
    publisher:'Test publisher',
    issued:{
      'date-parts':[[2020]]
    }
  }
},now-1000);

function db(result){

  return {

    collection(name){

      const q={

        where:()=>q,
        orderBy:()=>q,
        limit:()=>q,

        get:()=>
          name==='athena_verified_publication_metadata'

          ?Promise.resolve({
            docs:result.map(
              r=>({data:()=>r})
            )
          })

          :new Promise(()=>{})
      };

      return q;
    }
  };
}

test('learning recall returns completed verified result when other query stalls',async()=>{

  const r=await recentLearning(
    db([pub]),
    {
      now,
      timeoutMs:20
    }
  );

  assert.match(
    r,/Test publication/
  );

  assert.match(
    r,/other learning records were unavailable/
  );
});

test('partial empty query is not treated as complete absence of learning',async()=>{

  const r=await recentLearning(
    db([]),
    {
      now,
      timeoutMs:20
    }
  );

  assert.match(
    r,/could not fully access/
  );
});
