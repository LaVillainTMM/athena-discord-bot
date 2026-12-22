import {isSearchableKnowledge} from "./knowledgeSearchPolicy.js";

// Search only the existing indexed query.
// Never bypass verification.

export async function candidateWindow(query,pageSize=30){

  const first=await query.get();

  const eligible=page=>page.docs
    .map(doc=>({...doc.data(),knowledgeId:doc.id}))
    .filter(isSearchableKnowledge);

  const candidates=eligible(first);

  let inspected=first.size;
  let last=first;
  let secondPageFailed=false;

  if(first.size===pageSize&&candidates.length<5){
    try{
      last=await query.startAfter(first.docs.at(-1)).get();
      inspected+=last.size;
      candidates.push(...eligible(last));
    }catch{
      secondPageFailed=true;
    }
  }

  return {
    candidates,
    rawCandidateCount:inspected,
    ineligibleCount:inspected-candidates.length,
    candidateLimitReached:last.size===pageSize,
    secondPageFailed
  };
}
