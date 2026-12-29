import { GoogleGenerativeAI } from "@google/generative-ai";
import { admin, firestore } from "../firebase.js";
import { requireKnowledgeReviewer } from "./knowledgeAuthorization.js";
import { createApprovedClaimExtraction } from "./approvedClaimExtractionPolicy.js";
import { EXTRACTION_LIMITS, CLAIM_EXTRACTION_INSTRUCTIONS,
  buildExtractionPrompt, parseExtractionResponse, localExcerptCandidates } from "./claimExtractionPolicy.js";

import {circuit} from "../core/serviceContinuity.js";
const researchGate=circuit("gemini_claim_extraction",{max:1});
async function generate(snapshot) {
  const apiKey = process.env.GOOGLE_GENAI_API_KEY;
  const modelName = process.env.ATHENA_RESEARCH_MODEL?.trim();
  if (!apiKey || !modelName) throw new Error("Research model unavailable");
  const model = new GoogleGenerativeAI(apiKey).getGenerativeModel({
    model: modelName,
    systemInstruction: CLAIM_EXTRACTION_INSTRUCTIONS,
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: EXTRACTION_LIMITS.maxOutputTokens,
      responseMimeType: "application/json"
    }
  });
  const result = await researchGate.run(()=>model.generateContent(buildExtractionPrompt(snapshot), {
    timeout: EXTRACTION_LIMITS.timeoutMs
  }));
  return parseExtractionResponse(result.response.text());
}

const extract = createApprovedClaimExtraction({
  firestore,
  authorize: requireKnowledgeReviewer,
  timestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  generate:async snapshot=>{
    if(!process.env.GOOGLE_GENAI_API_KEY||!process.env.ATHENA_RESEARCH_MODEL?.trim()||!researchGate.available()){
      console.log("[ClaimExtraction] Local inconclusive candidates (provider unavailable)");
      return localExcerptCandidates(snapshot);
    }
    try{return await generate(snapshot);}catch{
      console.log("[ClaimExtraction] Local inconclusive candidates (provider failed)");
      return localExcerptCandidates(snapshot);
    }
  },
  enabled: () => ["ATHENA_KNOWLEDGE_APPROVAL", "ATHENA_KNOWLEDGE_ACQUISITION",
    "ATHENA_EVIDENCE_INSPECTION", "ATHENA_CLAIM_EXTRACTION"]
    .every(k => process.env[k] === "true")
});

export async function extractAuthorizedSnapshot(id, token){
  return extract(id,token);
}
