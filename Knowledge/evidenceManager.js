
import { createHash } from "node:crypto";
import { admin, firestore } from "../firebase.js";
import { COLLECTIONS } from "./knowledgeRepository.js";

export const SOURCE_TYPES = Object.freeze([
  "primary_research",
  "peer_reviewed_research",
  "government_record",
  "official_documentation",
  "academic_publication",
  "direct_observation",
  "historical_record",
  "secondary_source",
  "news_report",
  "user_statement",
  "unknown"
]);

export const EVIDENCE_RELATIONS = Object.freeze([
  "supports",
  "contradicts",
  "contextual",
  "inconclusive"
]);

function normalizeURL(value) {
  const url = new URL(value);

  if (!["https:", "http:"].includes(url.protocol)) {
    throw new Error("Unsupported source protocol");
  }

  if (url.username || url.password) {
    throw new Error("Source URL contains credentials");
  }

  url.hash = "";

  return url.toString();
}

export function createEvidenceId({
  knowledgeId,
  url,
  excerpt
}) {
  return createHash("sha256")
    .update(JSON.stringify([
      knowledgeId,
      url,
      excerpt
    ]))
    .digest("hex");
}

export async function registerEvidence({
  knowledgeId,
  title,
  publisher,
  url,
  excerpt,
  sourceType = "unknown",
  publishedAt = null
}) {
  if (!knowledgeId || !url || !excerpt) {
    throw new Error(
      "Knowledge ID, source URL and excerpt required"
    );
  }

  const normalizedURL = normalizeURL(url);
  const evidenceText = String(excerpt)
    .trim()
    .slice(0, 12000);

  if (!evidenceText) {
    throw new Error("Evidence excerpt is empty");
  }

  const evidenceId = createEvidenceId({
    knowledgeId,
    url: normalizedURL,
    excerpt: evidenceText
  });

  const ref = firestore
    .collection(COLLECTIONS.evidence)
    .doc(evidenceId);

  const claimRef = firestore
    .collection(COLLECTIONS.claims)
    .doc(knowledgeId);

  return firestore.runTransaction(async tx => {
    const claim = await tx.get(claimRef);
    const existing = await tx.get(ref);

    if (!claim.exists) {
      throw new Error("Knowledge claim not found");
    }

    if (existing.exists) {
      return {
        evidenceId,
        status: "existing"
      };
    }

    tx.set(ref, {
      evidenceId,
      knowledgeId,
      title: String(title || "").slice(0, 500),
      publisher: String(publisher || "").slice(0, 250),
      url: normalizedURL,
      excerpt: evidenceText,
      sourceType: SOURCE_TYPES.includes(sourceType)
        ? sourceType
        : "unknown",
      publishedAt: publishedAt
        ? String(publishedAt)
        : null,
      relation: "inconclusive",
      reviewStatus: "pending",
      authenticityConfirmed: false,
      sourceInspected: false,
      independenceGroup: null,
      reviewNotes: null,
      reviewedBy: null,
      reviewedAt: null,
      createdAt:
        admin.firestore.FieldValue.serverTimestamp(),
      schemaVersion: 1
    });

    return {
      evidenceId,
      status: "pending_review"
    };
  });
}

export async function getClaimEvidence(
  knowledgeId,
  limit = 50
) {
  const safeLimit = Math.max(
    1,
    Math.min(100, Math.floor(Number(limit) || 50))
  );

  const snapshot = await firestore
    .collection(COLLECTIONS.evidence)
    .where("knowledgeId", "==", knowledgeId)
    .limit(safeLimit)
    .get();

  return snapshot.docs.map(doc => ({
    ...doc.data(),
    evidenceId: doc.id
  }));
}
