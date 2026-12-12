
import 'dotenv/config';

import {admin,firestore} from '../firebase.js';

import {
  COLLECTION,
  newDevice
} from '../api/deviceRegistryPolicy.js';

async function main(){

  const app=admin.app();

  if(
    (app.options.projectId||
    app.options.credential?.projectId)
    !=='athenaai-memory'
  ) throw Error('Unexpected Firebase project');

  const owner=process.env.ATHENA_DESKTOP_OWNER_ID;

  if(!/^\d{17,20}$/.test(owner||'')) {
    throw Error('Owner ID not configured');
  }

  const [
    action,id,digest,platform,profile,label
  ]=process.argv.slice(2);

  const devices=firestore.collection(COLLECTION);

  if(action==='enroll'){

    const entry=newDevice({
      id,digest,owner,platform,profile,label
    });

    await devices.doc(id).create(entry);

    console.log(
      'Registered device:',id,
      'Expires:',new Date(entry.expiresAt).toISOString()
    );

  }else if(action==='list'){

    const snap=await devices
      .where('owner','==',owner)
      .limit(50)
      .get();

    console.log(JSON.stringify(

      snap.docs.map(x=>{

        const {
          id,label,platform,profile,status,expiresAt
        }=x.data();

        return {
          id,label,platform,profile,status,expiresAt
        };

      }),null,2
    ));

    if(snap.size===50) {
      console.log('List capped at 50 records.');
    }

  }else if(action==='revoke'){

    if(!/^[a-f0-9]{24}$/.test(id||'')) {
      throw Error('Invalid device ID');
    }

    await firestore.runTransaction(async tx=>{

      const ref=devices.doc(id);
      const snap=await tx.get(ref);

      if(
        !snap.exists ||
        snap.data().owner!==owner
      ) throw Error('Device not found');

      tx.update(ref,{
        status:'revoked',
        revokedAt:Date.now()
      });
    });

    console.log('Device revoked:',id);

  }else {

    throw Error('Use enroll, list or revoke');
  }
}

try {

  await main();

} catch {

  console.error(
    'Device registry operation failed. Check configuration, arguments and database permissions.'
  );

  process.exitCode=1;

} finally {

  await admin.app().delete();
}
