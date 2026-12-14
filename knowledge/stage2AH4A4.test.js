import test from 'node:test';
import assert from 'node:assert/strict';

import {
  learningQuestion,
  recentLearning
} from './recentLearning.js';

import {
  publicationFact
} from './publicPublicationPolicy.js';

import {
  recallFact
} from './officialRecallPolicy.js';

const now=Date.parse('2026-12-13T20:00:00Z');

const doi='10.1234/example';

const pub=publicationFact(doi,{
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

const recall=recallFact('23V838000',{
  Count:1,
  results:[{
    NHTSACampaignNumber:'23V838000',
    Manufacturer:'Example',
    ReportReceivedDate:'12/12/2023',
    PotentialNumberofUnitsAffected:100
  }]
},now-500);

const names=[
  'athena_verified_publication_metadata',
  'athena_verified_official_recalls'
];

function db(rows={}){

  return {

    collection(name){

      assert.ok(names.includes(name));

      const q={

        where:(...a)=>{
          assert.ok(['checkedAt','firstVerifiedAt'].includes(a[0]));
          return q;
        },

        orderBy:()=>q,

        limit:n=>{
          assert.equal(n,12);
          return q;
        },

        get:async()=>{

          if(rows[name] instanceof Error)
            throw rows[name];

          return {
            docs:(rows[name]||[])
              .map(r=>({data:()=>r}))
          };
        }
      };

      return q;
    }
  };
}

test('exact spoken question and common equivalents',()=>{

  for(const t of [

    "Athena, What's something new you've learned today?",

    'Hey Athena, what’s something new you’ve learned today?',

    'What did you learn today?',

    'What have you learned today?',

    'learning update'

  ]) assert.equal(
    learningQuestion(t),true,t
  );

  assert.equal(
    learningQuestion(
      'Athena, explain how humans learn today'
    ),
    false
  );
});

test('verified publication with honest limits and source',async()=>{

  const r=await recentLearning(
    db({[names[0]]:[pub]}),
    {now}
  );

  assert.match(r,/Example study/);
  assert.match(r,/not the study findings/);
  assert.match(r,/first discovery/);
  assert.match(r,/api.crossref.org/);
});

test('latest recall with voice response',async()=>{

  const r=await recentLearning(
    db({
      [names[0]]:[pub],
      [names[1]]:[recall]
    }),
    {now,voice:true}
  );

  assert.match(r,/23V838000/);
  assert.match(r,/100 potentially/);
  assert.doesNotMatch(r,/https:/);
});

test('tampered future and previous-day records excluded',async()=>{

  const r=await recentLearning(

    db({

      [names[0]]:[

        {
          ...pub,
          facts:{
            ...pub.facts,
            title:'fake'
          }
        },

        {...pub,checkedAt:now+1},

        {
          ...pub,
          checkedAt:Date.parse(
            '2026-12-13T04:59:00Z'
          )
        }
      ]
    }),

    {now}
  );

  assert.match(
    r,/no validated public record/
  );
});

test('query error is not reported as no learning',async()=>{

  const r=await recentLearning(
    db({
      [names[0]]:Error('private error')
    }),
    {now}
  );

  assert.match(r,/could not fully access/);
  assert.doesNotMatch(r,/private error/);
});

test('deadline and invalid time zone return honest fallback',async()=>{

  const slow={

    collection(){

      const q={
        where:()=>q,
        orderBy:()=>q,
        limit:()=>q,
        get:()=>new Promise(()=>{})
      };

      return q;
    }
  };

  assert.match(

    await recentLearning(
      slow,{now,timeoutMs:10}
    ),

    /cannot access/
  );

  assert.match(

    await recentLearning(
      db(),{now,zone:'invalid'}
    ),

    /cannot access/
  );
});
