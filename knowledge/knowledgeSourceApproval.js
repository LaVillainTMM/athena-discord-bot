
import {
  admin,
  firestore
} from "../firebase.js";

import {
  requireKnowledgeReviewer
} from "./knowledgeAuthorization.js";

import {
  buildSourceApproval,
  buildCandidatePrivacyApproval
} from "./knowledgeAuthorizationPolicy.js";

import {
  validateSourceSnapshot
} from "./evidenceInspectionPolicy.js";

import {
  validateCandidateProvenance,
  requireRegistrationId
} from "./claimRegistrationPolicy.js";

const COLLECTIONS = Object.freeze({

  snapshots:
    "athena_source_snapshots",

  candidates:
    "athena_claim_candidates",

  tasks:
    "athena_acquisition_queue",

  sources:
    "athena_research_sources",

  audit:
    "athena_knowledge_review_audit"
});

function requireApprovalEnabled() {

  if (
    process.env.ATHENA_KNOWLEDGE_APPROVAL
      !== "true"
  ) {

    throw new Error(
      "Knowledge approval disabled"
    );
  }
}

function validateResearchTask(
  task,
  sourceId
) {

  if (
    !task ||

    task.knowledgeScope !== "general" ||

    task.status !==
      "awaiting_source_inspection" ||

    !Array.isArray(
      task.discoveredSourceIds
    ) ||

    !task.discoveredSourceIds.includes(
      sourceId
    )
  ) {

    throw new Error(
      "Research task not eligible"
    );
  }
}

export { approveSourceProcessing } from "./approvedSourceInspectionRepository.js";

export async function approveCandidatePrivacy(
  candidateId,
  review,
  idToken
) {

  requireRegistrationId(candidateId);

  const reviewer =
    await requireKnowledgeReviewer(
      idToken,
      "approve_candidate_privacy"
    );

  const approval =
    buildCandidatePrivacyApproval(review);

  const candidateRef = firestore
    .collection(COLLECTIONS.candidates)
    .doc(candidateId);

  const auditRef = firestore
    .collection(COLLECTIONS.audit)
    .doc();

  return firestore.runTransaction(
    async tx => {

      requireApprovalEnabled();

      const candidateDoc =
        await tx.get(candidateRef);

      if (!candidateDoc.exists) {

        throw new Error(
          "Claim candidate not found"
        );
      }

      const candidate =
        candidateDoc.data();

      if (
        candidate.candidateId !== candidateId ||

        candidate.registrationStatus ===
          "registered"
      ) {

        throw new Error(
          "Candidate not eligible"
        );
      }

      const snapshotRef = firestore
        .collection(COLLECTIONS.snapshots)
        .doc(
          requireRegistrationId(
            candidate.snapshotId
          )
        );

      const snapshotDoc =
        await tx.get(snapshotRef);

      if (!snapshotDoc.exists) {

        throw new Error(
          "Source snapshot missing"
        );
      }

      const snapshot =
        snapshotDoc.data();

      if (
        !validateCandidateProvenance(
          candidate,
          snapshot
        ) ||

        snapshot.aiProcessingAllowed !== true ||

        snapshot.privacyReviewStatus !==
          "approved" ||

        snapshot.rightsReviewStatus !==
          "approved" ||

        snapshot.approvedContentHash !==
          snapshot.contentHash ||

        candidate.submittedBy !==
          snapshot.submittedBy ||

        candidate.acquisitionTaskId !==
          snapshot.acquisitionTaskId ||

        !Array.isArray(
          snapshot.candidateIds
        ) ||

        !snapshot.candidateIds.includes(
          candidateId
        )
      ) {

        throw new Error(
          "Candidate provenance or approval failed"
        );
      }

      const taskRef = firestore
        .collection(COLLECTIONS.tasks)
        .doc(
          requireRegistrationId(
            candidate.acquisitionTaskId
          )
        );

      const taskDoc =
        await tx.get(taskRef);

      validateResearchTask(
        taskDoc.data(),
        candidate.sourceId
      );

      if (
        taskDoc.data().requestedBy !==
          candidate.submittedBy
      ) {

        throw new Error(
          "Research operator mismatch"
        );
      }

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      tx.update(candidateRef, {

        ...approval,

        privacyApprovedBy:
          candidate.submittedBy,

        privacyReviewerUID:
          reviewer.uid,

        privacyApprovedAt:
          timestamp,

        updatedAt:
          timestamp
      });

      tx.set(auditRef, {

        action:
          "approve_candidate_privacy",

        reviewerUID:
          reviewer.uid,

        candidateId,

        snapshotId:
          candidate.snapshotId,

        contentHash:
          candidate.contentHash,

        reviewNotes:
          approval.privacyReviewNotes,

        createdAt:
          timestamp,

        schemaVersion: 1
      });

      return {

        status:
          "candidate_privacy_approved",

        candidateId,

        auditId:
          auditRef.id
      };
    }
  );
}
