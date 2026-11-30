import {
  buildKnowledgeSearchTerms
} from "./knowledgeSearchPolicy.js";
import { admin, firestore } from "../firebase.js";
import { COLLECTIONS } from "./knowledgeRepository.js";
import { evaluateEvidence } from "./knowledgeValidator.js";

const APPROVED_CLASSIFICATIONS = new Set([
  "established_fact",
  "directly_verified",
  "strongly_supported",
  "scientific_theory"
]);

export async function promoteKnowledge(
  knowledgeId,
  {
    approvedBy,
    reviewNotes,
    classification = "strongly_supported"
  } = {}
) {
  if (
    typeof approvedBy !== "string" ||
    !approvedBy.trim() ||
    typeof reviewNotes !== "string" ||
    !reviewNotes.trim()
  ) {
    throw new Error(
      "Authorized reviewer and review notes required"
    );
  }

  if (!APPROVED_CLASSIFICATIONS.has(classification)) {
    throw new Error("Invalid approved classification");
  }

  const claimRef = firestore
    .collection(COLLECTIONS.claims)
    .doc(knowledgeId);

  const knowledgeRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId);

  const queueRef = firestore
    .collection(COLLECTIONS.queue)
    .doc(knowledgeId);

  const evidenceQuery = firestore
    .collection(COLLECTIONS.evidence)
    .where("knowledgeId", "==", knowledgeId)
    .limit(101);

  return firestore.runTransaction(async tx => {
    const claimSnapshot = await tx.get(claimRef);
    const existing = await tx.get(knowledgeRef);
    const evidenceSnapshot = await tx.get(evidenceQuery);

    if (!claimSnapshot.exists) {
      throw new Error("Claim does not exist");
    }

    if (evidenceSnapshot.size > 100) {
      throw new Error(
        "Extended evidence review required"
      );
    }

    const evidence = evidenceSnapshot.docs.map(doc => ({
      ...doc.data(),
      evidenceId: doc.id
    }));

    const assessment = evaluateEvidence(evidence);

    if (!assessment.eligibleForApproval) {
      throw new Error(assessment.reason);
    }

    const claim = claimSnapshot.data();
    const previous = existing.exists
      ? existing.data()
      : null;

    const revision = previous
      ? Number(previous.revision || 1) + 1
      : 1;

    const timestamp =
      admin.firestore.FieldValue.serverTimestamp();

    if (previous) {
      const revisionRef = firestore
        .collection(COLLECTIONS.revisions)
        .doc(`${knowledgeId}_${revision - 1}`);

      tx.set(revisionRef, {
        knowledgeId,
        revision: revision - 1,
        previousRecord: previous,
        archivedAt: timestamp
      });
    }

        tx.set(knowledgeRef, {
      knowledgeId,
      title: claim.title,
      claim: claim.claim,
      content: claim.claim,
      subject: claim.subject,
      category: claim.category,
      domains: claim.domains || [],
      subjects: claim.subjects || [claim.subject],
      concepts: claim.concepts || [],
      source: claim.source,

      searchTerms: buildKnowledgeSearchTerms({
        title: claim.title,
        content: claim.claim,
        subject: claim.subject,
        category: claim.category,
        domains: claim.domains || [],
        subjects: claim.subjects || [],
        concepts: claim.concepts || []
      }),

      classification,
      verified: true,
      verificationStatus: "verified",
      evidenceIds: assessment.evidenceIds,
      evidenceAssessment: assessment,
      approvedBy: approvedBy.trim(),
      reviewNotes: reviewNotes.trim().slice(0, 10000),
      revision,
      schemaVersion: 1,
      cacheEligible: true,
      syncStatus: "pending",
      createdAt: previous?.createdAt || timestamp,
      updatedAt: timestamp,
      verifiedAt: timestamp
    });
    tx.update(claimRef, {
      verified: true,
      verificationStatus: "verified",
      classification,
      revision,
      updatedAt: timestamp
    });

    tx.set(queueRef, {
      status: "completed",
      completedAt: timestamp
    }, { merge: true });

    return {
      knowledgeId,
      revision,
      classification,
      status: "verified"
    };
  });
}
