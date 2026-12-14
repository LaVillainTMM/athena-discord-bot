import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import {
  recallId,
  recallInTopic,
  recallFact,
  recallURL,
  validCachedRecall,
  lookupRecall,
  formatRecall
} from './officialRecallPolicy.js';

const id='23V838000';

const row={
  NHTSACampaignNumber:id,
  Manufacturer:'Example Manufacturer',
  ReportReceivedDate:'12/12/2023',
  PotentialNumberofUnitsAffected:100
};

const data={
  Count:2,
  results:[row,{...row,ModelYear:'2022'}]
};

test('exact campaign and unambiguous public topic',()=>{

  assert.equal(recallId('23v838000'),id);

  assert.equal(
    recallInTopic('NHTSA recall '+id),id
  );

  for(const s of [
    'other '+id,
    'recall '+id+' 23V123000',
    'recall https://example.org'
  ]){
    assert.equal(recallInTopic(s),null);
  }

  assert.throws(
    ()=>recallURL('https://example.org')
  );
});

test('campaign totals not summed across model rows',()=>{

  const f=recallFact(id,data,100);

  assert.equal(f.facts.potentialUnits,100);
  assert.equal(f.incidentCausationVerified,false);
  assert.equal(f.vehicleApplicabilityVerified,false);
  assert.equal(f.sharedClaimPromotion,false);

  assert.match(
    formatRecall({fact:f}),
    /does not establish/
  );
});

test('invalid dates and inconsistent records rejected',()=>{

  for(const d of [

    {...data,Count:3},

    {
      Count:2,
      results:[
        row,
        {...row,PotentialNumberofUnitsAffected:200}
      ]
    },

    {
      Count:1,
      results:[
        {...row,ReportReceivedDate:'02/30/2023'}
      ]
    },

    {
      Count:1,
      results:[
        {...row,NHTSACampaignNumber:'23V123000'}
      ]
    }

  ]){
    assert.equal(recallFact(id,d),null);
  }
});

test('cache rejects stale and changed records',()=>{

  const f=recallFact(id,data,100);

  assert.deepEqual(
    validCachedRecall(id,f,101),f
  );

  assert.equal(
    validCachedRecall(id,f,86400100),null
  );

  assert.equal(
    validCachedRecall(id,{
      ...f,
      facts:{...f.facts,potentialUnits:1}
    },101),
    null
  );
});

test('verified source storage and shared rate limit',async()=>{

  let saved,calls=0;

  const db={
    runTransaction:async work=>work({get:async()=>({exists:saved!==undefined,data:()=>saved}),set:(_ref,f)=>{saved=f}}),
    collection:n=>{

      assert.equal(
        n,'athena_verified_official_recalls'
      );

      return {
        doc:k=>{

          assert.equal(k,id);

          return {
            get:async()=>({data:()=>saved}),
            set:async f=>{saved=f}
          };
        }
      };
    }
  };

  const fetchJSON=async u=>{
    calls++;
    assert.equal(u,recallURL(id));
    return data;
  };

  const deps={
    db,
    fetchJSON,
    runJob:async()=>({status:'recent'})
  };

  assert.equal(
    (await lookupRecall(id,deps)).status,
    'recent'
  );

  assert.equal(calls,0);

  assert.equal(
    (await lookupRecall(id,{
      ...deps,
      runJob:async w=>({
        status:'completed',
        result:await w()
      })
    })).status,
    'source_verified'
  );

  assert.equal(
    (await lookupRecall(id,deps)).status,
    'source_verified'
  );

  assert.equal(calls,1);
});

test('OAuth diagnostics never expose credential values',()=>{

  const s=readFileSync(
    new URL('../api/server.js',import.meta.url),
    'utf8'
  );

  const section=s.slice(
    s.indexOf('  const loginConfigIssues ='),
    s.indexOf('  app.get("/api/client/login-config"')
  );

  const lines=[];

  const env={
    ATHENA_DESKTOP_OWNER_ID:'123456789012345678',
    ATHENA_DESKTOP_CLIENT_ID:' bad ',
    ATHENA_DESKTOP_CLIENT_SECRET:'secret value'
  };

  const check=()=>runInNewContext(
    section+'\n desktopLogin();',
    {
      process:{env},
      console:{
        log:(...a)=>lines.push(a.join(' '))
      }
    }
  );

  assert.equal(check(),false);

  assert.match(
    lines[0],/ATHENA_DESKTOP_CLIENT_ID/
  );

  assert.match(
    lines[0],/ATHENA_DESKTOP_CLIENT_SECRET/
  );

  assert.doesNotMatch(
    lines[0],/secret value|123456789012345678/
  );

  env.ATHENA_DESKTOP_CLIENT_ID='987654321098765432';
  env.ATHENA_DESKTOP_CLIENT_SECRET='validsecret';

  assert.equal(check(),true);

  assert.match(
    lines[1],/"status":"configured"/
  );
});
