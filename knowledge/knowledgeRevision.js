import {MACHINE_ACTOR,machinePromotionEnabled,machinePromotionReview,eligibleReviewedEvidence} from "./reviewedPromotionPolicy.js";
import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS,
  createKnowledgeId
} from "./knowledgeRepository.js";

import {
  evaluateCorroboration
} from "./approvedCorroborationPolicy.js";

import {
  buildKnowledgeSearchTerms
} from "./knowledgeSearchPolicy.js";

import {
  requireKnowledgeReviewer
} from "./knowledgeAuthorization.js";

import {
  requireRegistrationId
} from "./claimRegistrationPolicy.js";

import {
  validateEvidenceProvenance
} from "./evidenceReviewPolicy.js";

import {
  buildPromotionApproval,
  validatePromotionClaim,
  validateEvidenceReviewAudit,
  buildPromotionState
} from "./knowledgePromotionPolicy.js";

const AUDIT_COLLECTION =
  "athena_knowledge_review_audit";

const MAX_PROMOTION_EVIDENCE = 20;

function requirePromotionEnabled() {

  if (
    process.env.ATHENA_KNOWLEDGE_APPROVAL
      !== "true" ||

    process.env.ATHENA_KNOWLEDGE_PROMOTION
      !== "true"
  ) {
    throw new Error(
      "Permanent knowledge promotion disabled"
    );
  }
}

function requireAuditId(value) {

  if (
    typeof value !== "string" ||
    !/^[a-zA-Z0-9]{20}$/.test(value)
  ) {
    throw new Error(
      "Invalid review audit ID"
    );
  }

  return value;
}

async function verifyEvidenceIntegrity(
  tx,
  evidence,
  claim
) {

  const auditRef = firestore
    .collection(AUDIT_COLLECTION)
    .doc(
      requireAuditId(
        evidence.reviewAuditId
      )
    );

  const candidateRef = firestore
    .collection("athena_claim_candidates")
    .doc(
      requireRegistrationId(
        evidence.candidateId
      )
    );

  const snapshotRef = firestore
    .collection("athena_source_snapshots")
    .doc(
      requireRegistrationId(
        evidence.snapshotId
      )
    );

  const sourceRef = firestore
    .collection("athena_research_sources")
    .doc(
      requireRegistrationId(
        evidence.sourceId
      )
    );

  const [
    auditDoc,
    candidateDoc,
    snapshotDoc,
    sourceDoc
  ] = await tx.getAll(
    auditRef,
    candidateRef,
    snapshotRef,
    sourceRef
  );

  if (
    !auditDoc.exists ||
    !candidateDoc.exists ||
    !snapshotDoc.exists ||
    !sourceDoc.exists
  ) {
    throw new Error(
      "Evidence provenance or audit missing"
    );
  }

  if (
    !validateEvidenceReviewAudit(
      evidence,
      auditDoc.data()
    )
  ) {
    throw new Error(
      "Evidence review audit mismatch"
    );
  }

  if (
    !validateEvidenceProvenance({

      evidence,

      candidate: candidateDoc.data(),

      snapshot: snapshotDoc.data(),

      source: sourceDoc.data(),

      claim
    })
  ) {
    throw new Error(
      "Evidence provenance validation failed"
    );
  }

  return true;
}

export async function promoteKnowledge(
  knowledgeId,
  review,
  idToken
) {

  requirePromotionEnabled();

  requireRegistrationId(knowledgeId);

  const reviewer =
    await requireKnowledgeReviewer(
      idToken,
      "promote_knowledge"
    );

  return promoteWithActor(knowledgeId,review,reviewer,false);
}

// Internal worker only; never accepts client-provided actor or approval.
export async function promotePreviouslyReviewed(knowledgeId,claim){
  if(!machinePromotionEnabled())return {status:"disabled"};
  const review=machinePromotionReview(claim);
  if(!review)return {status:"held"};
  return promoteWithActor(knowledgeId,review,{uid:MACHINE_ACTOR},true);
}

async function promoteWithActor(knowledgeId,review,reviewer,machine){
  requirePromotionEnabled();requireRegistrationId(knowledgeId);
  if(machine&&!machinePromotionEnabled())throw Error("Machine promotion disabled");
  const approval = buildPromotionApproval(review);

  const claimRef = firestore
    .collection(COLLECTIONS.claims)
    .doc(knowledgeId);

  const knowledgeRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId);

  const queueRef = firestore
    .collection(COLLECTIONS.queue)
    .doc(knowledgeId);

  const auditRef = firestore
    .collection(AUDIT_COLLECTION)
    .doc();

  const evidenceQuery = firestore
    .collection(COLLECTIONS.evidence)
    .where("knowledgeId", "==", knowledgeId)
    .limit(MAX_PROMOTION_EVIDENCE + 1);

  return firestore.runTransaction(
    async tx => {

      requirePromotionEnabled();

      const [
        claimDoc,
        existingDoc,
        queueDoc
      ] = await tx.getAll(
        claimRef,
        knowledgeRef,
        queueRef
      );

      if (!claimDoc.exists) {
        throw new Error(
          "Claim does not exist"
        );
      }

      if (existingDoc.exists) {

        return {

          status: "requires_reassessment",

          knowledgeId
        };
      }

      const claim = claimDoc.data();

      if (
        claim.knowledgeId !== knowledgeId ||

        typeof claim.claim !== "string" ||

        createKnowledgeId(claim.claim) !==
          knowledgeId
      ) {
        throw new Error(
          "Claim identity mismatch"
        );
      }

      if (
        !validatePromotionClaim(
          claim,
          approval
        )
      ) {
        throw new Error(
          "Claim approval or evidence revision invalid"
        );
      }

      if (
        !queueDoc.exists ||

        queueDoc.data().status !==
          "awaiting_approval" ||

        queueDoc.data().assessedEvidenceRevision
          !== claim.evidenceRevision
      ) {
        throw new Error(
          "Current validation assessment required"
        );
      }

      const evidenceSnapshot =
        await tx.get(evidenceQuery);

      if (
        evidenceSnapshot.size >
          MAX_PROMOTION_EVIDENCE
      ) {

        return {

          status: "requires_extended_review",

          knowledgeId
        };
      }

      const evidence =
        evidenceSnapshot.docs.map(doc => {

          const data = doc.data();

          if (
            data.evidenceId !== doc.id ||

            data.knowledgeId !== knowledgeId
          ) {
            throw new Error(
              "Evidence identity mismatch"
            );
          }

          return data;
        });

      const assessment =
        evaluateCorroboration(evidence);

      if (
        !assessment.eligibleForApproval
      ) {
        throw new Error(
          assessment.reason
        );
      }

      if(machine&&!eligibleReviewedEvidence(evidence,assessment))return {status:"held",knowledgeId};

      // Verify every evidence record,
      // including rejected evidence.

      for (const item of evidence) {

        await verifyEvidenceIntegrity(
          tx,
          item,
          claim
        );
      }

      // All Firestore reads must occur
      // before the transaction writes.

      requirePromotionEnabled();

      if(machine&&!machinePromotionEnabled())throw Error("Machine promotion disabled");
      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      const promotionState =
        buildPromotionState();

      const knowledgeRecord = {

        knowledgeId,

        title: claim.title,

        claim: claim.claim,

        content: claim.claim,

        subject: claim.subject,

        category: claim.category,

        domains: claim.domains || [],

        subjects:
          claim.subjects || [claim.subject],

        concepts: claim.concepts || [],

        source: claim.source,

        searchTerms:
          buildKnowledgeSearchTerms({

            title: claim.title,

            content: claim.claim,

            subject: claim.subject,

            category: claim.category,

            domains: claim.domains || [],

            subjects: claim.subjects || [],

            concepts: claim.concepts || []
          }),

        ...promotionState,

        classification:
          approval.classification,

        evidenceIds:
          assessment.evidenceIds,

        evidenceAssessment:
          assessment,

        evidenceRevision:
          claim.evidenceRevision,

        approvedBy:
          reviewer.uid,
        ...(machine?{approvalActor:"machine_reviewed_v1"}:{}),

        approvalAuditId:
          auditRef.id,

        reviewNotes:
          approval.reviewNotes,

        createdAt: timestamp,

        updatedAt: timestamp,

        verifiedAt: timestamp
      };

      tx.create(
        knowledgeRef,
        knowledgeRecord
      );

      tx.update(claimRef, {

        verified: true,

        verificationStatus: "verified",

        classification:
          approval.classification,

        revision: 1,

        sharedRetrievalAllowed: false,

        cacheEligible: false,

        approvalAuditId:
          auditRef.id,

        approvedBy:
          reviewer.uid,
        ...(machine?{approvalActor:"machine_reviewed_v1"}:{}),

        updatedAt: timestamp
      });

      tx.set(queueRef, {

        status: "completed",

        completedAt: timestamp,

        updatedAt: timestamp

      }, { merge: true });

      tx.create(auditRef, {

        action: "promote_knowledge",

        reviewerUID: reviewer.uid,
        ...(machine?{approvalActor:"machine_reviewed_v1"}:{}),

        knowledgeId,

        classification:
          approval.classification,

        evidenceRevision:
          claim.evidenceRevision,

        evidenceIds:
          assessment.evidenceIds,

        evidenceReviews:
          evidence.map(item => ({

            evidenceId:
              item.evidenceId,

            reviewRevision:
              item.reviewRevision,

            reviewAuditId:
              item.reviewAuditId,

            contentHash:
              item.contentHash
          })),

        assessment,

        reviewNotes:
          approval.reviewNotes,

        revision: 1,

        sharedRetrievalAllowed: false,

        createdAt: timestamp,

        schemaVersion: 1
      });

      return {

        status: "verified",

        knowledgeId,

        revision: 1,

        classification:
          approval.classification,

        auditId: auditRef.id,

        sharedRetrievalAllowed: false
      };
    }
  );
}
