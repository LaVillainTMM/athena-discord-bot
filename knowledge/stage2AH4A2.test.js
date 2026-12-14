import test from 'node:test';
import assert from 'node:assert/strict';
import {historyRow,accountHistory} from '../api/accountHistoryPolicy.js';
import {publicationFact,recordPublication,cachedPublication,publicationDOI} from './publicPublicationPolicy.js';
import {profileView} from '../api/desktopProfilePolicy.js';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {authenticateRegisteredDevice,newDevice,parseDeviceToken,COLLECTION} from '../api/deviceRegistryPolicy.js';

const account={identity:'uid',owner:'123456789012345678'};

const row={
  athena_user_id:'uid',
  discord_user_id:account.owner,
  text:'hello',
  response:'reply',
  platform:'discord',
  conversation_scope:'private_dm',
  is_ai_response:true,
  createdAt:{toDate:()=>new Date(0)}
};

test('history excludes other accounts and does not disclose shared-channel replies',()=>{

  assert.equal(historyRow(row,account).reply,'reply');

  assert.equal(
    historyRow({...row,discord_user_id:'other'},account),
    null
  );

  assert.equal(
    historyRow({...row,conversation_scope:'shared'},account).reply,
    null
  );

  assert.equal(
    historyRow({...row,conversation_scope:undefined},account),
    null
  );
});

test('history query is owner and identity scoped and rejects foreign cursor',async()=>{

  const filters=[];

  const q={
    where:(...a)=>{filters.push(a);return q},
    orderBy:()=>q,
    limit:()=>q,
    startAfter:()=>q,
    get:async()=>({
      docs:[{data:()=>row}],
      size:1
    }),
    doc:()=>({
      get:async()=>({
        exists:true,
        data:()=>({...row,discord_user_id:'other'})
      })
    })
  };

  const db={collection:()=>q};

  assert.equal(
    (await accountHistory(db,account,null)).messages.length,1
  );

  assert.deepEqual(filters,[
    ['athena_user_id','==','uid'],
    ['discord_user_id','==',account.owner]
  ]);

  await assert.rejects(
    accountHistory(db,account,'foreign'),
    /Invalid cursor/
  );
});

test('profile adds safe nation and voice summary, not biometric data',()=>{

  const p=profileView(account,{
    nation:'SleeperZ',
    voiceProfile:{
      profileId:'uid',
      totalSessions:2,
      secret:'not shown'
    }
  },[],null);

  assert.equal(p.nation,'SleeperZ');
  assert.equal(p.voiceProfile.totalSessions,2);
  assert.equal(p.voiceProfile.secret,undefined);
});

test('explicit additional Discord account and its device authenticate, unrelated account rejected',async()=>{

  const second='222222222222222222';
  const client='987654321098765432';

  const key='athena_registered_'+'a'.repeat(24)+'.'+'b'.repeat(64);

  const device=newDevice({
    ...parseDeviceToken(key),
    owner:second,
    platform:'windows',
    profile:'desktop',
    label:'PC'
  });

  const routes=new Map();

  const env={
    ATHENA_DESKTOP_OWNER_ID:account.owner,
    ATHENA_DESKTOP_CLIENT_ID:client,
    ATHENA_DEVICE_REGISTRY:'true',
    ATHENA_DESKTOP_ALLOWED_IDS:second
  };

  const src=readFileSync(
    new URL('../api/server.js',import.meta.url),
    'utf8'
  );

  runInNewContext(
    src.slice(
      src.indexOf('function registerClientRoutes(app)'),
      src.indexOf('export function startAthenaAPI()')
    )+'\nregisterClientRoutes(app);',
    {
      app:{
        get:(p,...h)=>routes.set(p,h),
        post:(p,...h)=>routes.set(p,h)
      },
      process:{env},
      Date,AbortSignal,Buffer,
      COLLECTION,authenticateRegisteredDevice,
      getAthenaUserIdForDiscordId:async id=>'uid-'+id,
      firestore:{
        collection:()=>({
          doc:()=>({
            get:async()=>({data:()=>device})
          })
        })
      },
      express:{
        json:()=> (req,res,next)=>next()
      },
      fetch:async(url,opts)=>({
        ok:true,
        json:async()=>({
          application:{id:client},
          user:{
            id:opts.headers.Authorization==='Bearer second-token'
              ?second:'333333333333333333',
            username:'user'
          },
          scopes:['identify'],
          expires:new Date(Date.now()+60000).toISOString()
        })
      })
    }
  );

  const me=token=>new Promise((resolve,reject)=>{

    const req={get:()=> 'Bearer '+token};

    const res={
      set(){},
      sendStatus:n=>resolve({code:n}),
      json:data=>resolve({code:200,data})
    };

    const h=routes.get('/api/client/me');

    const next=i=>()=>Promise.resolve(
      h[i](req,res,next(i+1))
    ).catch(reject);

    next(0)();
  });

  assert.equal(
    (await me('second-token')).data.discordId,
    second
  );

  assert.equal(
    (await me(key)).data.discordId,
    second
  );

  assert.equal(
    (await me('unknown-token')).code,
    403
  );

  env.ATHENA_DESKTOP_ALLOWED_IDS='';

  assert.equal((await me(key)).code,403);
});

const doi='10.1234/test';

const data={
  status:'ok',
  'message-type':'work',
  message:{
    DOI:doi,
    title:['Example publication'],
    publisher:'Example Press',
    issued:{'date-parts':[[2020]]}
  }
};

test('exact DOI metadata verified but article claims never promoted',()=>{

  const f=publicationFact(doi,data,100);

  assert.equal(f.status,'source_verified');
  assert.equal(f.facts.issuedYear,2020);
  assert.equal(f.articleClaimsVerified,false);

  assert.equal(
    publicationFact('10.1234/other',data),null
  );

  assert.equal(
    publicationDOI('https://evil.test'),null
  );

  assert.equal(
    publicationFact(doi,{
      ...data,
      message:{
        ...data.message,
        title:['<script>']
      }
    }),null
  );
});

test('only verified metadata gets stored in distinct collection and stale or changed cache rejected',async()=>{

  let saved;

  const db={
    runTransaction:async work=>work({get:async()=>({exists:saved!==undefined,data:()=>saved}),set:(_ref,f)=>{saved=f}}),
    collection:n=>{
      assert.equal(
        n,'athena_verified_publication_metadata'
      );

      return {
        doc:()=>({
          set:async f=>{saved=f},
          get:async()=>({data:()=>saved})
        })
      };
    }
  };

  assert.equal(
    await recordPublication(db,doi,{}),null
  );

  await recordPublication(db,doi,data);

  assert.equal(
    (await cachedPublication(db,doi,saved.checkedAt+1)).status,
    'source_verified'
  );

  assert.equal(
    await cachedPublication(db,doi,saved.checkedAt+86400001),
    null
  );

  saved.facts.title='changed';

  assert.equal(
    await cachedPublication(db,doi,saved.checkedAt+1),
    null
  );
});
