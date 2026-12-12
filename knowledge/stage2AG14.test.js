
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  newCase,
  collectCase
} from './privateInvestigationPolicy.js';

test('private collection skips exhausted sources before allocating inspection slots',async()=>{

  const urls=[
    'https://www.nhtsa.gov/one',
    'https://isp.idaho.gov/two',
    'https://www.ntsb.gov/three'
  ];

  const inspected=[];

  const result=await collectCase(
    newCase('owner','Idaho collision'),

    {
      discover:async()=>urls.map(
        url=>({url,title:'Example'})
      ),

      available:async candidates=>
        candidates.filter(url=>url!==urls[0]),

      inspect:async url=>{

        inspected.push(url);
        return null;
      }
    }
  );

  assert.deepEqual(
    new Set(inspected),
    new Set(urls.slice(1))
  );

  assert.equal(result.attempts.length,2);
  assert.equal(result.candidates.length,3);
});
