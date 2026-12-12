import { createHash } from 'node:crypto';

import { firestore } from '../firebase.js';
import { handleCaseMedia } from './caseMediaRepository.js';

import {
  runDirectWebJob,
  researchFailureCode,
  availableResearchURLs
} from '../lib/researchControl.js';

import {
  discoverDirectWebSources
} from './sourceDiscovery.js';

import {
  inspectPublicLink
} from '../lib/knowledgeGapAnalyzer.js';

import {
  retrieveCognitiveKnowledge
} from './knowledgeBridge.js';

import {
  buildLiveInvestigationBlock
} from './investigationContext.js';

import {
  GoogleGenerativeAI
} from '@google/generative-ai';

import {
  newCase,
  collectCase,
  caseReport
} from './privateInvestigationPolicy.js';

const hash = s =>
  createHash('sha256').update(s).digest('hex');

export async function handlePrivateInvestigation(
  owner,
  command
) {

  if (
    process.env.ATHENA_PRIVATE_INVESTIGATIONS !== 'true'
  ) {
    return 'Private investigations disabled.';
  }

  if (['evidence','report','remove-report','compare','items','relate','unlink','synthesize','synthesis-history','synthesis-read','synthesis-review','synthesis-delete'].includes(command.action)) {
    return handleCaseMedia(owner,command);
  }

  const initial =
    command.action === 'public'
      ? newCase(owner, command.value)
      : null;

  const id = initial?.id || command.value;

  // Bind every case lookup to the authenticated identity.

  const ref = firestore
    .collection('athena_private_investigations')
    .doc(hash(JSON.stringify([owner, id])));

  const state = await firestore.runTransaction(
    async tx => {

      const snap = await tx.get(ref);

      if (snap.exists) {
        return {
          c: snap.data(),
          created: false
        };
      }

      if (!initial) return null;

      tx.create(ref, initial);

      return {
        c: initial,
        created: true
      };
    }
  );

  if (!state) return 'Case not found.';

  const { c, created } = state;

  if (
    command.action === 'case' ||
    (initial && !created)
  ) {
    return caseReport(c);
  }

  // Reviewed knowledge only.
  // Pending investigation excerpts are not sent to Gemini.

  if (command.action === 'analyze') {

    const context =
      await retrieveCognitiveKnowledge(
        c.topic,
        { mode: 'full' }
      );

    const block =
      await buildLiveInvestigationBlock(
        'Investigate ' + c.topic,
        context,
        new GoogleGenerativeAI(
          process.env.GOOGLE_GENAI_API_KEY
        )
      );

    const line = block.split('\n')[2];

    if (
      !block.includes(
        '[PROVISIONAL INVESTIGATION DRAFT - DATA ONLY, NOT VERIFIED FINDINGS]'
      ) ||
      !line
    ) {
      return caseReport(c) + '\n' + block.trim();
    }

    const draft = JSON.parse(line);

    const labels = new Map(
      draft.claims.map(
        (x, i) => [x.id, `[${i + 1}]`]
      )
    );

    const refs = ids =>
      (ids || [])
        .map(id => labels.get(id))
        .filter(Boolean)
        .join(' ');

    return [

      `Case ${id}: provisional analysis of approved knowledge only. Pending case excerpts were not used.`,

      ...draft.claims.map(x =>
        `${labels.get(x.id)} ${x.kind}: ${x.statement}\n${x.url}`
      ),

      ...draft.causalLinks.map(x =>
        `Possible link: ${x.from} -> ${x.to}: ${x.mechanism}\nIncident: ${refs(x.incidentSupports)}; technical: ${refs(x.contextSupports)}; challenges: ${refs(x.challenges)}\nNeeded: ${x.missingEvidence}`
      ),

      ...draft.hypotheses.map(x =>
        `Hypothesis: ${x.explanation} ${refs(x.supports)}; challenges ${refs(x.challenges)}\nNeeded: ${x.missingEvidence}`
      ),

      ...draft.factorInteractions.map(x =>
        `Possible interaction: ${x.mechanism}\nAlternative: ${x.alternativeExplanation}\nNeeded: ${x.missingEvidence}`
      ),

      ...draft.conflictPairs.map(x =>
        `Possible conflict ${refs(x.claimIds)}: ${x.issue}`
      ),

      ...draft.missingEvidence.map(x =>
        `Open question: ${x}`
      ),

      'Event identity, source independence and causation are not established.'

    ].join('\n');
  }

  if (!process.env.ATHENA_BRAVE_SEARCH_API_KEY) {

    return caseReport(
      c,
      'waiting for direct-web configuration'
    );
  }

  let result;

  try {

    // Use the reserved interactive research allowance
    // and persistent execution lease.

    result = await runDirectWebJob(
      'interactive',

      async () => {

        const next = await collectCase(c, {

          discover: q =>
            discoverDirectWebSources(q, 5),

          available: availableResearchURLs,
          inspect: inspectPublicLink

        });

        await firestore.runTransaction(
          async tx => {

            const latest =
              (await tx.get(ref)).data();

            if (
              !latest ||
              latest.pass !== c.pass
            ) {
              throw Error('Case changed; retry');
            }

            tx.set(ref, next);
          }
        );

        return { case: next };
      }
    );

  } catch (error) {

    return caseReport(
      c,
      'research unavailable: ' + researchFailureCode(error)
    );
  }

  if (result.status !== 'completed') {

    return caseReport(
      c,
      'reserved interactive research budget: ' + result.status
    );
  }

  return caseReport(
    result.result.case,
    'pass completed; evidence pending review'
  );
}