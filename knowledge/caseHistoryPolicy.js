
import {createHash} from 'node:crypto';

import {
  synthesisInput,
  validateSynthesis,
  formatSynthesis
} from './caseSynthesisPolicy.js';

export const MAX_HISTORY = 4;

const labels = [
  'needs_review',
  'supported_for_review',
  'disputed',
  'rejected'
];

const hash = s =>
  createHash('sha256')
    .update(JSON.stringify(s))
    .digest('hex');

export function retainSynthesis(
  state,
  history,
  revision,
  findings,
  now=Date.now()
) {

  const snapshot=synthesisInput(state);

  if(snapshot.revision!==revision) {
    return {status:'stale'};
  }

  const clean=validateSynthesis(
    snapshot.input,
    {findings}
  );

  const id=hash([
    revision,clean
  ]).slice(0,24);

  if(history.some(x=>x.id===id)) {

    return {
      status:'retained',
      id,
      history
    };
  }

  if(history.length>=MAX_HISTORY) {
    return {status:'full'};
  }

  const entry={

    id,
    revision,
    createdAt:now,

    model:'gemini-2.5-flash',

    findings:clean,

    reviews:{},

    verified:false,

    sharedRetrievalAllowed:false
  };

  if(
    Buffer.byteLength(
      JSON.stringify(entry)
    )>40000
  ) {
    return {status:'too_large'};
  }

  return {
    status:'retained',
    id,
    history:[...history,entry]
  };
}

export function historyCommand(
  state,
  history,
  command,
  now=Date.now()
) {

  const [caseId,id,index,label]=
    command.value.split('/');

  const snapshot=synthesisInput(state);

  const current=x=>
    x.revision===snapshot.revision;

  if(command.action==='synthesis-history') {

    return {

      reply:[

        `Case ${caseId}: ${history.length}/${MAX_HISTORY} retained private drafts.`,

        ...history.map(x=>
          `${x.id} | ${current(x)?'current':'stale'} | ${new Date(x.createdAt).toISOString()} | ${x.findings.length} findings`
        ),

        'Current means evidence revision matches, not verified.',

        `Read: research synthesis-read: ${caseId}/DRAFT_ID`,

        `Delete: research synthesis-delete: ${caseId}/DRAFT_ID`

      ].join('\n')
    };
  }

  const entry=history.find(
    x=>x.id===id
  );

  if(!entry) {
    return {reply:'Draft not found.'};
  }

  if(command.action==='synthesis-delete') {

    return {

      history:history.filter(
        x=>x.id!==id
      ),

      reply:'Private draft removed from this archive; local copies and provider retention unaffected.'
    };
  }

  if(!current(entry)) {

    return {

      reply:'Stale draft: evidence changed. Content withheld; delete or rerun with consent.'
    };
  }

  if(
    entry.verified!==false ||
    entry.sharedRetrievalAllowed!==false
  ) {

    return {
      reply:'Invalid private draft state.'
    };
  }

  const findings=validateSynthesis(
    snapshot.input,
    {findings:entry.findings}
  );

  if(command.action==='synthesis-read') {

    return {

      reply:[

        `Private retained draft ${id}; owner labels are not verification.`,

        ...findings.map((f,i)=>
          `Finding ${i+1}: ${entry.reviews?.[i+1]?.label||'needs_review'} | ${f.kind} | ${f.explanation}`
        ),

        formatSynthesis(
          snapshot,findings,true
        ),

        `Review: research synthesis-review: ${caseId}/${id}/1/disputed`

      ].join('\n\n')
    };
  }

  const n=Number(index);

  if(
    command.action!=='synthesis-review' ||
    !Number.isInteger(n) ||
    n<1 ||
    n>findings.length ||
    !labels.includes(label)
  ) {

    return {
      reply:'Invalid finding or review label.'
    };
  }

  return {

    history:history.map(x=>
      x.id===id
        ? {

          ...x,

          reviews:{

            ...x.reviews,

            [n]:{
              label,
              updatedAt:now
            }
          }

        }
        : x
    ),

    reply:`Finding ${n}: ${label}. Private owner annotation only; not verified or shared.`
  };
}
