
import { createHash } from 'node:crypto';
import { firestore } from '../firebase.js';
import {retainSynthesis,historyCommand} from './caseHistoryPolicy.js';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { runCaseSynthesis, SYNTHESIS_PROMPT } from './caseSynthesisPolicy.js';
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

  if (command.action === 'synthesize') {

    if (
      process.env.ATHENA_CASE_SYNTHESIS !== 'true' ||
      process.env.ATHENA_PRIVATE_INVESTIGATIONS !== 'true' ||
      !process.env.GOOGLE_GENAI_API_KEY
    ) {
      return 'Private synthesis disabled or not configured.';
    }

    return runCaseSynthesis(command,{

      load: async id=>{

        const {c,archive}=refs(owner,id);

        return firestore.runTransaction(
          async tx=>{

            const cs=await tx.get(c);

            const ms=await tx.get(archive);

            if (!cs.exists) return null;

            return {
              c:cs.data(),

              entries:
                ms.data()?.entries||[],

              relations:
                ms.data()?.relations||[]
            };
          }
        );
      },

      persist: async (id,revision,findings)=>{

        const {c,archive}=refs(owner,id);

        return firestore.runTransaction(async tx=>{

          const cs=await tx.get(c);

          const ms=await tx.get(archive);

          if(!cs.exists) {
            return {status:'stale'};
          }

          const data=ms.data()||{};

          const result=retainSynthesis(
            {
              c:cs.data(),
              entries:data.entries||[],
              relations:data.relations||[]
            },

            data.synthesisHistory||[],

            revision,
            findings
          );

          if(result.status==='retained') {

            tx.set(
              archive,

              {
                synthesisHistory:
                  result.history
              },

              {merge:true}
            );
          }

          return {
            status:result.status,
            id:result.id
          };
        });
      },

      generate: async input=>{

        const model=new GoogleGenerativeAI(
          process.env.GOOGLE_GENAI_API_KEY
        ).getGenerativeModel({

          model:'gemini-2.5-flash',

          systemInstruction:SYNTHESIS_PROMPT,

          generationConfig:{
            responseMimeType:'application/json',
            maxOutputTokens:4096
          }

        },{timeout:25000});

        const result=await model.generateContent(
          JSON.stringify(input)
        );

        return result.response.text();
      }
    });
  }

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

    if (['synthesis-history','synthesis-read','synthesis-review','synthesis-delete'].includes(command.action)) {

      const data=archiveSnap.data()||{};

      const result=historyCommand(

        {
          c:caseSnap.data(),
          entries,
          relations:data.relations||[]
        },

        data.synthesisHistory||[],

        command
      );

      if(result.history) {

        tx.set(
          archive,

          {
            synthesisHistory:result.history
          },

          {merge:true}
        );
      }

      return result.reply;
    }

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

        synthesisHistory:[],

        relations:liveRelations(
          comparisonItems(
            caseSnap.data(),
            remaining
          ),
          archiveSnap.data()?.relations
        )

      },{merge:true});

      return `Report ${reportId} removed from this case archive; retained synthesis drafts also cleared. Local copies and provider retention are unaffected.`;
    }

    throw Error('Unsupported media command');
  });
}
