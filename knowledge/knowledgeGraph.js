
import { admin, firestore } from "../firebase.js";

import {
  COLLECTIONS,
  registerClaim
} from "./knowledgeRepository.js";

import {
  createRelationship,
  validateKnowledgeId
} from "./knowledgeRelationships.js";

function isVerified(record) {
  return (
    record?.verified === true &&
    record?.verificationStatus === "verified"
  );
}

function timestamp() {
  return admin.firestore.FieldValue.serverTimestamp();
}

export async function registerKnowledgeRelationship({
  sourceId,
  targetId,
  type,
  description,
  context = "",
  evidence = []
}) {

  const relationship = createRelationship({
    sourceId,
    targetId,
    type,
    description,
    context
  });

  const sourceRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(relationship.sourceId);

  const targetRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(relationship.targetId);

  const relationshipRef = firestore
    .collection(COLLECTIONS.relationships)
    .doc(relationship.relationshipId);

  const [sourceSnapshot, targetSnapshot] =
    await firestore.getAll(sourceRef, targetRef);

  if (
    !sourceSnapshot.exists ||
    !targetSnapshot.exists
  ) {
    throw new Error(
      "Both knowledge records must exist"
    );
  }

  const source = sourceSnapshot.data();
  const target = targetSnapshot.data();

  if (!isVerified(source) || !isVerified(target)) {
    throw new Error(
      "Both endpoint records must be verified"
    );
  }

  const claimText = JSON.stringify({
    relationshipId: relationship.relationshipId,
    sourceId: relationship.sourceId,
    sourceClaim: source.claim || source.content,
    relationship: relationship.type,
    targetId: relationship.targetId,
    targetClaim: target.claim || target.content,
    description: relationship.description,
    context: relationship.context
  });

  // Relationship evidence is reviewed independently.
  const claim = await registerClaim({
    title: `Relationship: ${relationship.type}`,
    claim: claimText,
    subject: source.subject || "Unclassified",
    category: "Knowledge Relationships",
    source: "athena_knowledge_graph",
    evidence
  });

  return firestore.runTransaction(async tx => {

    const currentSource = await tx.get(sourceRef);
    const currentTarget = await tx.get(targetRef);
    const existing = await tx.get(relationshipRef);

    if (
      !isVerified(currentSource.data()) ||
      !isVerified(currentTarget.data()) ||
      currentSource.data().revision !== source.revision ||
      currentTarget.data().revision !== target.revision
    ) {
      throw new Error(
        "Knowledge records changed during registration"
      );
    }

    if (existing.exists) {
      return {
        relationshipId: relationship.relationshipId,
        claimId: existing.data().claimId,
        status: "existing"
      };
    }

    tx.set(relationshipRef, {
      ...relationship,

      claimId: claim.knowledgeId,

      sourceRevision: source.revision || 1,
      targetRevision: target.revision || 1,

      createdAt: timestamp(),
      updatedAt: timestamp(),

      cacheEligible: false,
      syncStatus: "not_eligible"
    });

    return {
      relationshipId: relationship.relationshipId,
      claimId: claim.knowledgeId,
      status: "pending"
    };
  });
}

export async function refreshRelationshipVerification(
  relationshipId
) {

  validateKnowledgeId(relationshipId);

  const relationshipRef = firestore
    .collection(COLLECTIONS.relationships)
    .doc(relationshipId);

  return firestore.runTransaction(async tx => {

    const snapshot = await tx.get(relationshipRef);

    if (!snapshot.exists) {
      throw new Error("Relationship not found");
    }

    const relationship = snapshot.data();

    const sourceRef = firestore
      .collection(COLLECTIONS.knowledge)
      .doc(relationship.sourceId);

    const targetRef = firestore
      .collection(COLLECTIONS.knowledge)
      .doc(relationship.targetId);

    const claimRef = firestore
      .collection(COLLECTIONS.knowledge)
      .doc(relationship.claimId);

    const source = await tx.get(sourceRef);
    const target = await tx.get(targetRef);
    const claim = await tx.get(claimRef);

    const endpointsValid =
      isVerified(source.data()) &&
      isVerified(target.data());

    const revisionsValid =
      endpointsValid &&
      source.data().revision ===
        relationship.sourceRevision &&
      target.data().revision ===
        relationship.targetRevision;

    const claimValid = isVerified(claim.data());

    const verified =
      endpointsValid &&
      revisionsValid &&
      claimValid;

    const verificationStatus = verified
      ? "verified"
      : !endpointsValid || !revisionsValid
        ? "requires_reassessment"
        : "pending";

    const claimRevision = claimValid
      ? claim.data().revision
      : null;

    const changed =
      relationship.verified !== verified ||
      relationship.verificationStatus !==
        verificationStatus ||
      (relationship.claimRevision || null) !==
        claimRevision;

    if (!changed) {
      return {
        relationshipId,
        verified,
        verificationStatus,
        revision: relationship.revision
      };
    }

    const revision =
      Number(relationship.revision || 1) + 1;

    const revisionRef = firestore
      .collection(COLLECTIONS.revisions)
      .doc(
        `relationship_${relationshipId}_${revision - 1}`
      );

    tx.set(revisionRef, {
      relationshipId,
      revision: revision - 1,
      previousRecord: relationship,
      archivedAt: timestamp()
    });

    tx.update(relationshipRef, {
      verified,
      verificationStatus,
      claimRevision,
      revision,

      evidenceIds: verified
        ? claim.data().evidenceIds || []
        : [],

      cacheEligible: verified,

      syncStatus: "pending",
      updatedAt: timestamp(),

      verifiedAt: verified
        ? timestamp()
        : null
    });

    return {
      relationshipId,
      verified,
      verificationStatus,
      revision
    };
  });
}

export async function getKnowledgeRelationships(
  knowledgeId,
  limit = 20
) {

  validateKnowledgeId(knowledgeId);

  const safeLimit = Math.max(
    1,
    Math.min(50, Math.floor(Number(limit) || 20))
  );

  const snapshot = await firestore
    .collection(COLLECTIONS.relationships)
    .where("endpointIds", "array-contains", knowledgeId)
    .limit(safeLimit)
    .get();

  const results = [];

  for (const doc of snapshot.docs) {

    const relationship = doc.data();

    if (!isVerified(relationship)) {
      continue;
    }

    const sourceRef = firestore
      .collection(COLLECTIONS.knowledge)
      .doc(relationship.sourceId);

    const targetRef = firestore
      .collection(COLLECTIONS.knowledge)
      .doc(relationship.targetId);

    const claimRef = firestore
      .collection(COLLECTIONS.knowledge)
      .doc(relationship.claimId);

    const [source, target, claim] =
      await firestore.getAll(
        sourceRef,
        targetRef,
        claimRef
      );

    if (
      !isVerified(source.data()) ||
      !isVerified(target.data()) ||
      !isVerified(claim.data())
    ) {
      continue;
    }

    if (
      source.data().revision !==
        relationship.sourceRevision ||
      target.data().revision !==
        relationship.targetRevision ||
      claim.data().revision !==
        relationship.claimRevision
    ) {
      continue;
    }

    results.push({
      ...relationship,
      relationshipId: doc.id
    });
  }

  return results;
}
