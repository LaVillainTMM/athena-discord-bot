import {
  GoogleGenerativeAI
} from "@google/generative-ai";

import {
  firestore
} from "../firebase.js";

import {
  validateSourceSnapshot
} from "./evidenceInspectionPolicy.js";

import {
  registerExtractedClaims
} from "./evidenceInspection.js";

import {
  EXTRACTION_LIMITS,
  CLAIM_EXTRACTION_INSTRUCTIONS,
  buildExtractionPrompt,
  parseExtractionResponse,
  validateExtractedClaims
} from "./claimExtractionPolicy.js";

const SNAPSHOT_COLLECTION =
  "athena_source_snapshots";

const TASK_COLLECTION =
  "athena_acquisition_queue";

let extractionRunning = false;

function requireAuthorizedOperator(
  operatorId
) {

  const allowed = new Set(
    String(
      process.env.ATHENA_KNOWLEDGE_ADMIN_IDS || ""
    )
      .split(",")
      .map(id => id.trim())
      .filter(Boolean)
  );

  if (
    typeof operatorId !== "string" ||
    !allowed.has(operatorId)
  ) {
    throw new Error(
      "Unauthorized extraction operator"
    );
  }

  return operatorId;
}

function requireExtractionEnabled() {

  if (
    process.env.ATHENA_CLAIM_EXTRACTION
      !== "true" ||

    process.env.ATHENA_EVIDENCE_INSPECTION
      !== "true" ||

    process.env.ATHENA_KNOWLEDGE_ACQUISITION
      !== "true"
  ) {
    throw new Error(
      "Claim extraction disabled"
    );
  }
}

function requireDocumentId(value) {

  if (
    typeof value !== "string" ||
    !/^[a-f0-9]{64}$/.test(value)
  ) {
    throw new Error(
      "Invalid document ID"
    );
  }

  return value;
}

async function generateClaimCandidates(
  snapshot
) {

  const apiKey =
    process.env.GOOGLE_GENAI_API_KEY;

  const modelName =
    process.env.ATHENA_RESEARCH_MODEL?.trim();

  if (!apiKey) {
    throw new Error(
      "Research API key unavailable"
    );
  }

  if (!modelName) {
    throw new Error(
      "Research model not configured"
    );
  }

  const genAI =
    new GoogleGenerativeAI(apiKey);

  const model =
    genAI.getGenerativeModel({
      model: modelName,

      systemInstruction:
        CLAIM_EXTRACTION_INSTRUCTIONS,

      generationConfig: {
        temperature: 0.1,

        maxOutputTokens:
          EXTRACTION_LIMITS.maxOutputTokens,

        responseMimeType:
          "application/json"
      }
    });

  const prompt =
    buildExtractionPrompt(snapshot);

  const result =
    await model.generateContent(
      prompt,
      {
        timeout:
          EXTRACTION_LIMITS.timeoutMs
      }
    );

  const raw =
    result.response.text();

  const claims =
    parseExtractionResponse(raw);

  return validateExtractedClaims(
    snapshot,
    claims
  );
}

export async function extractAuthorizedSnapshot(
  snapshotId,
  authenticatedOperatorId
) {

  requireExtractionEnabled();

  const operatorId =
    requireAuthorizedOperator(
      authenticatedOperatorId
    );

  requireDocumentId(snapshotId);

  if (extractionRunning) {
    return {
      status: "busy"
    };
  }

  extractionRunning = true;

  const startedAt = Date.now();

  try {

    const snapshotRef = firestore
      .collection(SNAPSHOT_COLLECTION)
      .doc(snapshotId);

    const snapshotDoc =
      await snapshotRef.get();

    if (!snapshotDoc.exists) {
      return {
        status: "missing"
      };
    }

    const snapshot =
      snapshotDoc.data();

    if (
      snapshot.snapshotId !== snapshotId ||

      snapshot.submittedBy !== operatorId ||

      !validateSourceSnapshot(snapshot)
    ) {
      throw new Error(
        "Snapshot authorization or integrity failed"
      );
    }

    if (
      snapshot.inspectionStatus !== "pending"
    ) {
      return {
        status: "already_processed"
      };
    }

    // Explicit approval is required before
    // transmitting source text to Gemini.

    if (
      snapshot.aiProcessingAllowed !== true ||

      snapshot.privacyReviewStatus !== "approved" ||

      snapshot.rightsReviewStatus !== "approved" ||

      snapshot.processingApprovedBy !== operatorId
    ) {
      return {
        status: "awaiting_processing_approval"
      };
    }

    const taskId =
      requireDocumentId(
        snapshot.acquisitionTaskId
      );

    const taskDoc = await firestore
      .collection(TASK_COLLECTION)
      .doc(taskId)
      .get();

    const task =
      taskDoc.data();

    if (
      !taskDoc.exists ||

      task.requestedBy !== operatorId ||

      task.knowledgeScope !== "general" ||

      task.status !==
        "awaiting_source_inspection" ||

      !Array.isArray(
        task.discoveredSourceIds
      ) ||

      !task.discoveredSourceIds.includes(
        snapshot.sourceId
      )
    ) {
      return {
        status: "task_not_eligible"
      };
    }

    const extraction =
      await generateClaimCandidates(
        snapshot
      );

    if (
      extraction.acceptedCount === 0
    ) {

      console.log(
        "[ClaimExtraction]",
        JSON.stringify({
          status: "no_accepted_claims",

          rejectedCount:
            extraction.rejectedCount,

          durationMs:
            Date.now() - startedAt
        })
      );

      return {
        status: "no_accepted_claims",

        acceptedCount: 0,

        rejectedCount:
          extraction.rejectedCount
      };
    }

    // Recheck the snapshot before storing
    // any proposed claims.

    requireExtractionEnabled();

    const latestDoc =
      await snapshotRef.get();

    const latest =
      latestDoc.data();

    if (
      !latestDoc.exists ||

      latest.snapshotId !== snapshotId ||

      !validateSourceSnapshot(latest) ||

      latest.contentHash !==
        snapshot.contentHash ||

      latest.submittedBy !== operatorId ||

      latest.acquisitionTaskId !== taskId ||

      latest.inspectionStatus !== "pending" ||

      latest.aiProcessingAllowed !== true ||

      latest.privacyReviewStatus !== "approved" ||

      latest.rightsReviewStatus !== "approved" ||

      latest.processingApprovedBy !== operatorId
    ) {
      return {
        status: "snapshot_changed"
      };
    }

    const registration =
      await registerExtractedClaims(
        {
          snapshotId,

          claims:
            extraction.candidates.map(
              candidate => ({
                claim: candidate.claim,

                excerpt: candidate.excerpt,

                proposedRelation:
                  candidate.proposedRelation
              })
            )
        },
        operatorId
      );

    const result = {
      status: registration.status,

      snapshotId,

      acceptedCount:
        extraction.acceptedCount,

      rejectedCount:
        extraction.rejectedCount,

      duplicateCount:
        extraction.duplicateCount,

      createdCount:
        registration.created,

      durationMs:
        Date.now() - startedAt
    };

    console.log(
      "[ClaimExtraction]",
      JSON.stringify(result)
    );

    return result;

  } finally {

    extractionRunning = false;
  }
}
