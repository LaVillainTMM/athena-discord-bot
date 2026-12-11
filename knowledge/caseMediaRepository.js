
import { createHash } from 'node:crypto';
import { firestore } from '../firebase.js';
import { compareCase, comparisonItems, liveRelations } from './caseComparisonPolicy.js';

import {
  MAX_CASE_REPORTS,
  caseMediaID,
  makeCaseMediaEntry,
  addCaseMedia,
  caseMediaReply
} from './caseMediaPolicy.js';

function refs(owner,id) {

  const key = createHash('sha256')
    .update(JSON.stringify([owner,id]))
    .digest('hex');

  const c = firestore
    .collection('athena_private_investigations')
    .doc(key);

  return {
    c,
    archive: c.collection('media_archive')
      .doc('reports')
  };
}

export async function preflightCaseMedia(
  owner,id,input
) {

  const {c,archive} = refs(owner,id);

  const [caseSnap,archiveSnap] =
    await firestore.getAll(c,archive);

  if (!caseSnap.exists) {
    return {status:'not_found'};
  }

  const entries =
    archiveSnap.data()?.entries || [];

  const reportId = caseMediaID(
    input.question,
    input.files.map(f=>f.source)
  );

  const existing =
    entries.find(x=>x.id===reportId);

  if (existing) {
    return {
      status:'reused',
      entry:existing
    };
  }

  return {
    status: entries.length >= MAX_CASE_REPORTS
      ? 'full'
      : 'ready'
  };
}

export async function saveCaseMedia(
  owner,id,report
) {

  const {c,archive} = refs(owner,id);

  const entry = makeCaseMediaEntry(report);

  return firestore.runTransaction(async tx=>{

    const caseSnap = await tx.get(c);

    const archiveSnap = await tx.get(archive);

    if (!caseSnap.exists) {
      throw Error('Case not found');
    }

    const next = addCaseMedia(
      archiveSnap.data()?.entries || [],
      entry
    );

    if (!next.reused) {
      tx.set(archive,{
        entries:next.entries
      },{merge:true});
    }

    return next.entry;
  });
}

export async function handleCaseMedia(
  owner,command
) {

  const [id,reportId] =
    command.value.split('/');

  const {c,archive} = refs(owner,id);

  return firestore.runTransaction(async tx=>{

    const caseSnap = await tx.get(c);

    const archiveSnap = await tx.get(archive);

    if (!caseSnap.exists) {
      return 'Case not found.';
    }

    const entries =
      archiveSnap.data()?.entries || [];

    if (['compare','items','relate','unlink'].includes(command.action)) {

      const result=compareCase(
        caseSnap.data(),
        entries,
        archiveSnap.data()?.relations,
        command
      );

      if (result.relations) {

        tx.set(
          archive,
          {relations:result.relations},
          {merge:true}
        );
      }

      return result.reply;
    }

    if (command.action === 'evidence') {

      return [
        `Case ${id}: ${entries.length}/${MAX_CASE_REPORTS} private provisional reports.`,

        ...entries.map(e=>
          `${e.id}: ${e.report.sources.map(s=>s.name).join(', ')}; ${e.report.observations.length} observations`
        ),

        `Read: research report: ${id}/REPORT_ID`,
        `Remove: research remove-report: ${id}/REPORT_ID`

      ].join('\n');
    }

    const entry =
      entries.find(e=>e.id===reportId);

    if (!entry) return 'Report not found.';

    if (command.action === 'report') {
      return caseMediaReply(entry);
    }

    if (command.action === 'remove-report') {

      const remaining=entries.filter(
        e=>e.id!==reportId
      );

      tx.set(archive,{
        entries:remaining,

        relations:liveRelations(
          comparisonItems(
            caseSnap.data(),
            remaining
          ),
          archiveSnap.data()?.relations
        )

      },{merge:true});

      return `Report ${reportId} removed from this case archive. Local copies and provider retention are unaffected.`;
    }

    throw Error('Unsupported media command');
  });
}
