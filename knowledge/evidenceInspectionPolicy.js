
import { createHash } from "node:crypto";

export const INSPECTION_LIMITS = Object.freeze({
  maxContentLength: 60000,
  maxExcerptLength: 2000,
  maxClaimLength: 1500,
  maxClaimsPerSource: 10
});

export const SOURCE_CONTENT_TYPES = Object.freeze([
  "abstract",
  "full_text",
  "official_record",
  "technical_documentation",
  "authorized_excerpt"
]);

export const PROPOSED_RELATIONS = Object.freeze([
  "supports",
  "contradicts",
  "contextual",
  "inconclusive"
]);

export function hashSourceContent(content) {
  if (typeof content !== "string") {
    throw new Error("Invalid source content");
  }

  return createHash("sha256")
    .update(content, "utf8")
    .digest("hex");
}

export function buildSourceSnapshot({
  sourceId,
  content,
  contentType,
  contentURL,
  rightsBasis,
  submittedBy
} = {}) {

  if (
    typeof sourceId !== "string" ||
    !/^[a-f0-9]{64}$/.test(sourceId)
  ) {
    throw new Error("Invalid source ID");
  }

  if (
    typeof content !== "string" ||
    !content.trim() ||
    content.length >
      INSPECTION_LIMITS.maxContentLength
  ) {
    throw new Error("Invalid source content");
  }

  if (
    !SOURCE_CONTENT_TYPES.includes(contentType)
  ) {
    throw new Error("Invalid content type");
  }

  const url = new URL(contentURL);

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password
  ) {
    throw new Error("Invalid content URL");
  }

  url.hash = "";

  if (
    typeof rightsBasis !== "string" ||
    !rightsBasis.trim() ||
    rightsBasis.length > 1000
  ) {
    throw new Error(
      "Content usage authorization required"
    );
  }

  if (
    typeof submittedBy !== "string" ||
    !submittedBy.trim() ||
    submittedBy.length > 250
  ) {
    throw new Error("Submitter required");
  }

  const contentHash =
    hashSourceContent(content);

  const snapshotId =
    createHash("sha256")
      .update(JSON.stringify([
        sourceId,
        contentHash,
        contentType,
        url.toString()
      ]))
      .digest("hex");

  return {
    snapshotId,
    sourceId,
    content,
    contentHash,
    contentType,
    contentURL: url.toString(),

    rightsBasis: rightsBasis.trim(),
    submittedBy: submittedBy.trim(),

    inspectionStatus: "pending",
    reviewStatus: "pending",

    verified: false,
    authenticityConfirmed: false,
    sourceInspected: false,
    sharedRetrievalAllowed: false,

    schemaVersion: 1
  };
}

export function validateSourceSnapshot(snapshot) {
  if (
    !snapshot ||
    typeof snapshot.content !== "string"
  ) {
    return false;
  }

  try {
    const rebuilt =
      buildSourceSnapshot(snapshot);

    return (
      rebuilt.contentHash ===
        snapshot.contentHash &&

      rebuilt.snapshotId ===
        snapshot.snapshotId
    );

  } catch {
    return false;
  }
}

export function buildClaimCandidate(
  snapshot,
  {
    claim,
    excerpt,
    proposedRelation = "inconclusive"
  } = {}
) {

  if (!validateSourceSnapshot(snapshot)) {
    throw new Error(
      "Source integrity check failed"
    );
  }

  if (
    typeof claim !== "string" ||
    !claim.trim() ||
    claim.length >
      INSPECTION_LIMITS.maxClaimLength
  ) {
    throw new Error("Invalid claim");
  }

  if (
    typeof excerpt !== "string" ||
    !excerpt.trim() ||
    excerpt.length >
      INSPECTION_LIMITS.maxExcerptLength
  ) {
    throw new Error("Invalid excerpt");
  }

  const excerptStart =
    snapshot.content.indexOf(excerpt);

  if (excerptStart === -1) {
    throw new Error(
      "Excerpt not present in source"
    );
  }

  if (
    !PROPOSED_RELATIONS.includes(
      proposedRelation
    )
  ) {
    throw new Error(
      "Invalid proposed evidence relation"
    );
  }

  const candidateId =
    createHash("sha256")
      .update(JSON.stringify([
        snapshot.snapshotId,
        claim.trim(),
        excerpt
      ]))
      .digest("hex");

  return {
    candidateId,

    sourceId: snapshot.sourceId,

    snapshotId: snapshot.snapshotId,

    contentHash: snapshot.contentHash,

    claim: claim.trim(),

    excerpt,

    excerptStart,

    excerptEnd:
      excerptStart + excerpt.length,

    proposedRelation,

    relation: "inconclusive",

    classification: "unverified",

    verificationStatus: "pending",

    reviewStatus: "pending",

    verified: false,

    sourceInspected: false,

    authenticityConfirmed: false,

    sharedRetrievalAllowed: false,

    schemaVersion: 1
  };
}
