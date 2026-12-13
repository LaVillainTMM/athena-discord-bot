import {admin,firestore} from '../firebase.js';

try{

  const app=admin.app();

  if((app.options.projectId||app.options.credential?.projectId)!=='athenaai-memory')
    throw Error('Unexpected project');

  const states={};

  for(const id of [
    'knowledge_inventory','legacy_review_v1','universal_index'
  ]){

    const s=await firestore.collection('athena_worker_status')
      .doc(id).get();

    const d=s.data()||{};

    states[id]={
      status:d.status||'missing',
      totalInspected:d.totalInspected??null,
      endOfCollection:d.endOfCollection??null,
      counts:d.counts||{}
    };
  }

  const statuses={};

  for(const status of [
    'pending_review','triaged',
    'evidence_preparation_required','restricted'
  ]){

    const s=await firestore.collection('athena_legacy_migration')
      .where('status','==',status).count().get();

    statuses[status]=s.data().count;
  }

  console.log(JSON.stringify({
    states,
    migrationStatusCounts:statuses,
    notice:'Read only; selected statuses, not all knowledge records.'
  },null,2));

}catch{

  console.error('Backlog diagnostic failed. Check project and credentials.');
  process.exitCode=1;

}finally{

  await admin.app().delete();
}
