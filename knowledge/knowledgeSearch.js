import {
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  getSynchronizedKnowledge
} from "./knowledgeSync.js";

import {
  tokenizeKnowledgeText,
  isSearchableKnowledge,
  rankKnowledgeRecords
} from "./knowledgeSearchPolicy.js";

import {candidateWindow} from "./searchCandidateWindow.js";
import {approvedFallback} from "./recoveryPolicy.js";

const MAX_QUERY_TERMS = 10;
const MAX_CANDIDATES = 30;
const MAX_RESULTS = 5;

export async function searchKnowledge(
  query,
  options = {}
) {
  const startedAt = Date.now();

  const terms = tokenizeKnowledgeText(
    String(query ?? "").slice(0, 2000)
  ).slice(0, MAX_QUERY_TERMS);

  const limit = Math.max(
    1,
    Math.min(
      MAX_RESULTS,
      Math.floor(
        Number(options.limit) ||
        MAX_RESULTS
      )
    )
  );

  if (terms.length === 0) {
    return {
      status: "empty_query",
      records: [],
      durationMs: 0
    };
  }

  try {
    let primaryFailed=false;
    const window=await candidateWindow(
      firestore.collection(COLLECTIONS.knowledge)
        .where("searchTerms","array-contains-any",terms)
        .limit(MAX_CANDIDATES),MAX_CANDIDATES
    ).catch(() => {
      primaryFailed=true;
      return {
        candidates:[],
        rawCandidateCount:0,
        ineligibleCount:0
      };
    });
    const {candidates, ...scan}=window;

    // Keep a bounded reserve of candidates in case a top match
    // is no longer authorized or its revision changed.
    const records = [], seen = new Set();

    let checked = 0, failures = 0;
    let fallbackRaw=0, fallbackEligible=0;
    let fallbackIncomplete=false, fallbackTruncated=false;

    const inspect = async rows => {

    for (const candidate of rankKnowledgeRecords(query,rows,10)) {
      if (
        !/^[a-f0-9]{64}$/.test(candidate.knowledgeId) ||
        seen.has(candidate.knowledgeId)
      ) continue;

      seen.add(candidate.knowledgeId);
      if (records.length >= limit) break;
      checked++;

      try {
        const current = await getSynchronizedKnowledge(
          candidate.knowledgeId
        );

        if (
          current &&
          current.knowledgeId === candidate.knowledgeId &&
          isSearchableKnowledge(current) &&
          current.revision === candidate.revision &&
          current.evidenceRevision === candidate.evidenceRevision
        ) {
          records.push({
            ...current,
            relevanceScore: candidate.relevanceScore
          });
        }
      } catch (error) {
        failures++;
        console.warn(
          "[KnowledgeSearch] Record unavailable:",
          candidate.knowledgeId,
          error.message
        );
      }
    }

    };
    await inspect(candidates);

    let universalRaw=0,universalFailures=0;
    if(records.length<limit){
      try{
        const page=await firestore.collection("athena_knowledge_index")
          .where("searchTerms","array-contains-any",terms).limit(15).get();
        universalRaw=page.size;
        const current=[];
        for(const doc of page.docs){
          if(records.some(r=>r.knowledgeId===doc.id)||! /^[a-f0-9]{64}$/.test(doc.id))continue;
          const hint=doc.data();
          try{
            const r=await getSynchronizedKnowledge(doc.id);
            if(r&&isSearchableKnowledge(r)&&r.knowledgeId===doc.id&&
              r.revision===hint.revision&&r.evidenceRevision===hint.evidenceRevision&&
              r.sharingAuditId===hint.sharingAuditId)current.push(r);
          }catch{universalFailures++;}
        }
        for(const r of rankKnowledgeRecords(query,current,limit)){
          if(records.length>=limit||records.some(x=>x.knowledgeId===r.knowledgeId))continue;
          seen.add(r.knowledgeId);records.push(r);
        }
      }catch{universalFailures++;}
    }

    if (!records.length) {
      try {
        const fallback=await approvedFallback(
          firestore.collection(COLLECTIONS.knowledge)
            .where("sharedRetrievalAllowed","==",true)
            .limit(MAX_CANDIDATES),
          query,MAX_CANDIDATES
        );

        fallbackRaw=fallback.raw;
        fallbackEligible=fallback.candidates.length;
        fallbackIncomplete=fallback.incomplete;
        fallbackTruncated=fallback.truncated;

        await inspect(fallback.candidates);

      } catch {
        fallbackIncomplete=true;
      }
    }

    const diagnostic = records.length
      ? "authorized_match"
      : primaryFailed || fallbackIncomplete || universalFailures ||
        failures || scan.secondPageFailed
        ? "retrieval_incomplete"
        : scan.rawCandidateCount === 0 && fallbackRaw === 0 && universalRaw===0
          ? "no_indexed_or_shared_candidates"
          : !candidates.length && !fallbackEligible
            ? "no_eligible_candidates"
            : "no_authorized_match_in_bounded_scan";

    Object.assign(scan,{
      diagnostic,
      primaryFailed,
      universalRaw,universalFailures,
      fallbackRaw,
      fallbackEligible,
      fallbackIncomplete,
      fallbackTruncated
    });

    const result = {
      status: records.length > 0
        ? "found"
        : failures > 0 || universalFailures || scan.secondPageFailed || primaryFailed || fallbackIncomplete
          ? "unavailable"
          : "no_matching_knowledge",
      candidateCount: candidates.length,
      ...scan,
      checked,
      failures,
      records,
      durationMs: Date.now() - startedAt
    };


    console.log(
      "[KnowledgeSearch]",
      JSON.stringify({
        status: result.status,
        candidateCount:
          result.candidateCount,
        ...scan,
        checked: result.checked,
        failures: result.failures,
        returned: records.length,
        durationMs: result.durationMs
      })
    );

    return result;

  } catch (error) {
    console.error(
      "[KnowledgeSearch] Failed:",
      error.message
    );

    return {
      status: "unavailable",
      records: [],
      durationMs: Date.now() - startedAt
    };
  }
}
