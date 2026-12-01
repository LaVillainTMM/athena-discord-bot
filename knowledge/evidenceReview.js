import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  requireKnowledgeReviewer
} from "./knowledgeAuthorization.js";

import {
  requireRegistrationId
} from "./claimRegistrationPolicy.js";

import {
  buildEvidenceReview,
  validateEvidenceProvenance
} from "./evidenceReviewPolicy.js";

const AUDIT_COLLECTION =
  "athena_knowledge_review_audit";

export async function reviewKnowledgeEvidence(
  evidenceId,
  review,
  idToken
) {

  requireRegistrationId(evidenceId);

  const reviewer =
    await requireKnowledgeReviewer(
      idToken,
      "review_evidence"
    );

  const assessment =
    buildEvidenceReview(review);

  const evidenceRef = firestore
    .collection(COLLECTIONS.evidence)
    .doc(evidenceId);

  const auditRef = firestore
    .collection(AUDIT_COLLECTION)
    .doc();

  return firestore.runTransaction(
    async tx => {

      if (
        process.env.ATHENA_KNOWLEDGE_APPROVAL
          !== "true"
      ) {
        throw new Error(
          "Knowledge approval disabled"
        );
      }

      const evidenceDoc =
        await tx.get(evidenceRef);

      if (!evidenceDoc.exists) {
        throw new Error(
          "Evidence record not found"
        );
      }

      const evidence =
        evidenceDoc.data();

      if (
        evidence.evidenceId !== evidenceId
      ) {
        throw new Error(
          "Evidence identity mismatch"
        );
      }

      const knowledgeId =
        requireRegistrationId(
          evidence.knowledgeId
        );

      const claimRef = firestore
        .collection(COLLECTIONS.claims)
        .doc(knowledgeId);

      const verifiedRef = firestore
        .collection(COLLECTIONS.knowledge)
        .doc(knowledgeId);

      const queueRef = firestore
        .collection(COLLECTIONS.queue)
        .doc(knowledgeId);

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
        claimDoc,
        verifiedDoc,
        queueDoc,
        candidateDoc,
        snapshotDoc,
        sourceDoc
      ] = await tx.getAll(
        claimRef,
        verifiedRef,
        queueRef,
        candidateRef,
        snapshotRef,
        sourceRef
      );

      if (
        !claimDoc.exists ||
        !candidateDoc.exists ||
        !snapshotDoc.exists ||
        !sourceDoc.exists
      ) {
        throw new Error(
          "Evidence provenance incomplete"
        );
      }

      const claim = claimDoc.data();

      if (
        verifiedDoc.exists ||
        claim.verified === true
      ) {
        return {
          status: "requires_reassessment",
          knowledgeId,
          evidenceId
        };
      }

      if (
        !validateEvidenceProvenance({
          evidence,
          candidate: candidateDoc.data(),
          snapshot: snapshotDoc.data(),
          claim,
          source: sourceDoc.data()
        })
      ) {
        throw new Error(
          "Evidence provenance review failed"
        );
      }

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      const previousRevision =
        evidence.reviewRevision || 0;

      const reviewRevision =
        previousRevision + 1;

      tx.update(evidenceRef, {

        ...assessment,

        reviewedBy: reviewer.uid,

        reviewerUID: reviewer.uid,

        reviewedAt: timestamp,

        reviewRevision,

        reviewAuditId: auditRef.id,

        updatedAt: timestamp
      });

      // Invalidate the previous assessment.

      tx.update(claimRef, {

        verified: false,

        verificationStatus: "pending",

        classification: "unverified",

        sharedRetrievalAllowed: false,

        cacheEligible: false,

        evidenceAssessment:
          admin.firestore.FieldValue.delete(),

        assessedEvidenceRevision:
          admin.firestore.FieldValue.delete(),

        evidenceRevision:
          admin.firestore.FieldValue.increment(1),

        updatedAt: timestamp
      });

      // Requeue the claim for validation.

      tx.set(queueRef, {

        knowledgeId,

        task: "validate_claim",

        status: "pending",

        attempts: 0,

        createdAt:
          queueDoc.data()?.createdAt ||
          timestamp,

        updatedAt: timestamp
      });

      // Preserve the review decision.

      tx.set(auditRef, {

        action: "review_evidence",

        reviewerUID: reviewer.uid,

        knowledgeId,

        evidenceId,

        sourceId: evidence.sourceId,

        snapshotId: evidence.snapshotId,

        contentHash: evidence.contentHash,

        previousReviewStatus:
          evidence.reviewStatus || "pending",

        previousReviewRevision:
          previousRevision,

        reviewRevision,

        assessment,

        createdAt: timestamp,

        schemaVersion: 1
      });

      return {

        status: assessment.reviewStatus,

        knowledgeId,

        evidenceId,

        reviewRevision,

        auditId: auditRef.id,

        validationQueued: true
      };
    }
  );
}
