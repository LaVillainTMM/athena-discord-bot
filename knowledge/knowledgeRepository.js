import { createHash } from "node:crypto";
import { admin, firestore } from "../firebase.js";

const COLLECTIONS = Object.freeze({
  knowledge: "athena_knowledge",
  claims: "athena_claims",
  evidence: "athena_evidence",
  revisions: "athena_knowledge_revisions",
  relationships: "athena_knowledge_relationships",
  queue: "athena_learning_queue"
});

export { COLLECTIONS };

export function createKnowledgeId(claim) {
  const normalized = String(claim || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

  if (!normalized) {
    throw new Error("Knowledge claim is required");
  }

  return createHash("sha256")
    .update(normalized)
    .digest("hex");
}

export async function registerClaim({
  title,
  claim,
  subject = "Unclassified",
  category = "General",
  domains = [],
  subjects = [],
  concepts = [],
  source = "unknown",
  evidence = []
}) {
  if (
    typeof claim !== "string" ||
    !claim.trim() ||
    claim.length > 20000
  ) {
    throw new Error("Invalid knowledge claim");
  }

  const knowledgeId = createKnowledgeId(claim);

  const ref = firestore
    .collection(COLLECTIONS.claims)
    .doc(knowledgeId);

  const queueRef = firestore
    .collection(COLLECTIONS.queue)
    .doc(knowledgeId);

  return firestore.runTransaction(async transaction => {
    const existing = await transaction.get(ref);

    if (existing.exists) {
      return {
        knowledgeId,
        status: "existing",
        created: false
      };
    }

    const timestamp =
      admin.firestore.FieldValue.serverTimestamp();

    transaction.set(ref, {
      knowledgeId,
      title: String(title || claim).slice(0, 250),
      claim: claim.trim(),
      subject,
category,

domains: Array.isArray(domains)
  ? domains.filter(x => typeof x === "string")
      .slice(0, 20)
  : [],

subjects: Array.isArray(subjects)
  ? subjects.filter(x => typeof x === "string")
      .slice(0, 20)
  : [],

concepts: Array.isArray(concepts)
  ? concepts.filter(x => typeof x === "string")
      .slice(0, 30)
  : [],

source: String(source).slice(0, 10000),
      evidenceCandidates: Array.isArray(evidence)
        ? evidence.filter(e => typeof e === "string")
            .slice(0, 20)
            .map(e => e.slice(0, 10000))
        : [],
      verified: false,
      verificationStatus: "pending",
      classification: "unverified",
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      schemaVersion: 1
    });

    transaction.set(queueRef, {
      knowledgeId,
      task: "validate_claim",
      status: "pending",
      attempts: 0,
      createdAt: timestamp
    });

    return {
      knowledgeId,
      status: "pending",
      created: true
    };
  });
}

export async function getKnowledgeRecord(knowledgeId) {
  const snapshot = await firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId)
    .get();

  if (!snapshot.exists) {
    return null;
  }

  const record = snapshot.data();

  if (
    record.verified !== true ||
    record.verificationStatus !== "verified"
  ) {
    return null;
  }

  return {
    ...record,
    knowledgeId: snapshot.id
  };
}

export async function getPendingClaims(limit = 10) {
  const safeLimit = Math.max(
    1,
    Math.min(50, Number(limit) || 10)
  );

  const snapshot = await firestore
    .collection(COLLECTIONS.claims)
    .where("verificationStatus", "==", "pending")
    .limit(safeLimit)
    .get();

  return snapshot.docs.map(doc => ({
    ...doc.data(),
    knowledgeId: doc.id
  }));
}
