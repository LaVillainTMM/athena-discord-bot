
import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS,
  createKnowledgeId
} from "./knowledgeRepository.js";

import {
  createEvidenceId
} from "./evidenceManager.js";

import {
  requireRegistrationId,
  canAssociateClaim,
  buildRegistrationPayload
} from "./claimRegistrationPolicy.js";

const REGISTRATION_COLLECTIONS =
  Object.freeze({

    candidates:
      "athena_claim_candidates",

    snapshots:
      "athena_source_snapshots",

    sources:
      "athena_research_sources",

    tasks:
      "athena_acquisition_queue"
  });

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
      "Unauthorized registration operator"
    );
  }

  return operatorId;
}

function requireRegistrationEnabled() {

  if (
    process.env.ATHENA_CLAIM_REGISTRATION
      !== "true" ||

    process.env.ATHENA_KNOWLEDGE_ACQUISITION
      !== "true" ||

    process.env.ATHENA_EVIDENCE_INSPECTION
      !== "true"
  ) {
    throw new Error(
      "Claim registration disabled"
    );
  }
}

export async function registerResearchCandidate(
  candidateId,
  authenticatedOperatorId
) {

  requireRegistrationEnabled();

  const operatorId =
    requireAuthorizedOperator(
      authenticatedOperatorId
    );

  requireRegistrationId(candidateId);

  const candidateRef = firestore
    .collection(
      REGISTRATION_COLLECTIONS.candidates
    )
    .doc(candidateId);

  return firestore.runTransaction(
    async tx => {

      requireRegistrationEnabled();

      const candidateDoc =
        await tx.get(candidateRef);

      if (!candidateDoc.exists) {
        return {
          status: "candidate_missing"
        };
      }

      const candidate =
        candidateDoc.data();

      if (
        candidate.candidateId !== candidateId ||

        candidate.submittedBy !== operatorId
      ) {
        throw new Error(
          "Candidate authorization failed"
        );
      }

      if (
        candidate.registrationStatus ===
          "registered"
      ) {
        return {
          status: "already_registered",

          knowledgeId:
            candidate.knowledgeId,

          evidenceId:
            candidate.evidenceId
        };
      }

      const snapshotId =
        requireRegistrationId(
          candidate.snapshotId
        );

      const sourceId =
        requireRegistrationId(
          candidate.sourceId
        );

      const taskId =
        requireRegistrationId(
          candidate.acquisitionTaskId
        );

      const snapshotRef = firestore
        .collection(
          REGISTRATION_COLLECTIONS.snapshots
        )
        .doc(snapshotId);

      const sourceRef = firestore
        .collection(
          REGISTRATION_COLLECTIONS.sources
        )
        .doc(sourceId);

      const taskRef = firestore
        .collection(
          REGISTRATION_COLLECTIONS.tasks
        )
        .doc(taskId);

      const [
        snapshotDoc,
        sourceDoc,
        taskDoc
      ] = await tx.getAll(
        snapshotRef,
        sourceRef,
        taskRef
      );

      if (
        !snapshotDoc.exists ||

        !sourceDoc.exists ||

        !taskDoc.exists
      ) {
        throw new Error(
          "Research provenance incomplete"
        );
      }

      const snapshot =
        snapshotDoc.data();

      const source =
        sourceDoc.data();

      const task =
        taskDoc.data();

      if (
        snapshot.snapshotId !== snapshotId ||

        snapshot.acquisitionTaskId !== taskId ||

        snapshot.submittedBy !== operatorId ||

        snapshot.processingApprovedBy !== operatorId ||

        candidate.privacyApprovedBy !== operatorId ||

        task.requestedBy !== operatorId ||

        !Array.isArray(snapshot.candidateIds) ||

        !snapshot.candidateIds.includes(
          candidateId
        )
      ) {
        throw new Error(
          "Research authorization mismatch"
        );
      }

      const payload =
        buildRegistrationPayload({
          candidate,
          snapshot,
          source,
          task
        });

      const knowledgeId =
        createKnowledgeId(
          payload.claim.claim
        );

      const sourceURL =
        new URL(payload.evidence.url);

      if (
        sourceURL.protocol !== "https:" ||

        sourceURL.username ||

        sourceURL.password
      ) {
        throw new Error(
          "Invalid research source URL"
        );
      }

      sourceURL.hash = "";

      payload.evidence.url =
        sourceURL.toString();

      const evidenceId =
        createEvidenceId({

          knowledgeId,

          url: payload.evidence.url,

          excerpt:
            payload.evidence.excerpt
      });

      const claimRef = firestore
        .collection(COLLECTIONS.claims)
        .doc(knowledgeId);

      const evidenceRef = firestore
        .collection(COLLECTIONS.evidence)
        .doc(evidenceId);

      const queueRef = firestore
        .collection(COLLECTIONS.queue)
        .doc(knowledgeId);

      const verifiedRef = firestore
        .collection(COLLECTIONS.knowledge)
        .doc(knowledgeId);

      const [
        claimDoc,
        evidenceDoc,
        queueDoc,
        verifiedDoc
      ] = await tx.getAll(
        claimRef,
        evidenceRef,
        queueRef,
        verifiedRef
      );

      if (verifiedDoc.exists) {
        return {
          status: "requires_reassessment",
          knowledgeId
        };
      }

      const existingClaim =
        claimDoc.exists
          ? claimDoc.data()
          : null;

      if (
        !canAssociateClaim(
          existingClaim,
          payload.claim.claim
        )
      ) {
        return {
          status: "requires_claim_review",
          knowledgeId
        };
      }

      if (evidenceDoc.exists) {

        const existingEvidence =
          evidenceDoc.data();

        if (
          existingEvidence.knowledgeId !== knowledgeId ||

          existingEvidence.sourceId !== sourceId ||

          existingEvidence.contentHash !== snapshot.contentHash ||

          existingEvidence.excerpt !== candidate.excerpt
        ) {
          return {
            status: "requires_evidence_review",
            knowledgeId,
            evidenceId
          };
        }
      }

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      const newEvidence =
        !evidenceDoc.exists;

      if (!claimDoc.exists) {

        tx.set(claimRef, {

          ...payload.claim,

          knowledgeId,

          evidenceCandidates: [],

          evidenceRevision: 1,

          revision: 1,

          createdAt: timestamp,

          updatedAt: timestamp
        });

      } else if (newEvidence) {

        tx.update(claimRef, {

          verified: false,

          verificationStatus: "pending",

          classification: "unverified",

          sharedRetrievalAllowed: false,

          evidenceAssessment:
            admin.firestore.FieldValue.delete(),

          evidenceRevision:
            admin.firestore.FieldValue.increment(1),

          updatedAt: timestamp
        });
      }

      if (newEvidence) {

        tx.set(evidenceRef, {

          ...payload.evidence,

          knowledgeId,

          evidenceId,

          createdAt: timestamp,

          updatedAt: timestamp
        });
      }

      if (
        newEvidence ||
        !queueDoc.exists ||
        !claimDoc.exists
      ) {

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
      }

      tx.update(candidateRef, {

        registrationStatus: "registered",

        knowledgeId,

        evidenceId,

        registeredBy: operatorId,

        registeredAt: timestamp,

        updatedAt: timestamp
      });

      return {

        status: "registered",

        knowledgeId,

        evidenceId,

        claimCreated:
          !claimDoc.exists,

        evidenceCreated:
          newEvidence
      };
    }
  );
}
