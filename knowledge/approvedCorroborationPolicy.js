import { isDeepStrictEqual } from "node:util";
import { buildEvidenceReview } from "./evidenceReviewPolicy.js";
import { evaluateEvidence } from "./knowledgeValidationPolicy.js";
import { requireRegistrationId } from "./claimRegistrationPolicy.js";

export const MAX_ASSESSMENT_EVIDENCE = 20;

const auditId = x =>
  typeof x === "string" && /^[A-Za-z0-9]{20}$/.test(x);

const primary = new Set([
  "primary_research",
  "government_record",
  "official_documentation",
  "direct_observation",
  "historical_record"
]);

export function reconstructReview(e, a, claim) {

  if (
    !auditId(e.reviewAuditId) ||
    e.reviewRevision !== 1 ||
    typeof e.reviewerUID !== "string" ||
    !e.reviewerUID ||
    e.reviewedBy !== e.reviewerUID ||
    !a ||
    a.action !== "review_evidence" ||
    a.schemaVersion !== 1 ||
    a.previousReviewStatus !== "pending" ||
    a.previousReviewRevision !== 0 ||
    a.reviewRevision !== 1 ||

    !Number.isSafeInteger(a.claimEvidenceRevisionAtReview) ||
    a.claimEvidenceRevisionAtReview < 1 ||
    a.claimEvidenceRevisionAtReview >= claim.evidenceRevision ||

    a.evidenceHash !== e.reviewedEvidenceHash ||

    !isDeepStrictEqual(a.createdAt, e.reviewedAt) ||

    !a.assessment ||
    typeof a.assessment !== "object" ||

    ![
      "knowledgeId",
      "evidenceId",
      "sourceId",
      "snapshotId",
      "contentHash",
      "candidateHash",
      "registrationAuditId",
      "privacyApprovalAuditId",
      "processingApprovalAuditId",
      "reviewerUID"
    ].every(k => a[k] === e[k])
  ) {
    throw new Error("Evidence review audit mismatch");
  }

  const s = a.assessment;

  const rebuilt = buildEvidenceReview({
    ...s,
    decision: s.reviewStatus,
    privacyApproved: s.privacyReviewStatus === "approved",
    rightsApproved: s.rightsReviewStatus === "approved"
  });

  if (
    !isDeepStrictEqual(s, rebuilt) ||
    !Object.entries(rebuilt).every(
      ([k,v]) => isDeepStrictEqual(e[k], v)
    )
  ) {
    throw new Error("Reviewed assessment changed");
  }

  return rebuilt;
}

// Merge connected copies conservatively,
// even when their research-origin labels differ.

export function evaluateCorroboration(evidence) {

  const base = evaluateEvidence(evidence);

  const items = evidence.filter(e =>
    e &&
    base.evidenceIds.includes(e.evidenceId) &&
    e.reviewStatus === "approved" &&
    e.relation === "supports" &&
    e.independenceConfirmed === true &&
    /^[a-f0-9]{64}$/.test(e.independenceGroup)
  );

  const parent = items.map((_, i) => i);

  const root = i =>
    parent[i] === i
      ? i
      : (parent[i] = root(parent[i]));

  const keys = new Map();

  for (const [i, e] of items.entries()) {

    for (const key of [
      "sourceId",
      "url",
      "contentHash",
      "independenceGroup"
    ]) {

      if (typeof e[key] !== "string" || !e[key]) {
        throw new Error("Source identity missing");
      }

      const token = `${key}:${e[key]}`;

      if (keys.has(token)) {
        parent[root(i)] = root(keys.get(token));
      } else {
        keys.set(token, i);
      }
    }
  }

  const groups = new Set(
    items.map((_, i) => root(i))
  );

  const primaryGroups = new Set(
    items.flatMap((e, i) =>
      primary.has(e.sourceType) ? [root(i)] : []
    )
  );

  const result = {

    ...base,

    independentSourceCount: groups.size,

    primarySourceCount: primaryGroups.size,

    evidenceIds: [...base.evidenceIds].sort(),

    corroborationSchemaVersion: 1
  };

  if (base.eligibleForApproval && groups.size < 2) {

    return {
      ...result,
      eligibleForApproval: false,
      classification: "unverified",
      verificationStatus: "requires_more_evidence",
      reason: "Independent source copies collapsed"
    };
  }

  return result;
}

export function createCorroborationProcessor({
  firestore,
  readAssessmentEvidence,
  timestamp,
  deleteField
}) {

  const ref = (collection, id) =>
    firestore.collection(collection).doc(id);

  return async function processLearningTask(task) {

    const id = requireRegistrationId(task?.taskId);

    if (task.knowledgeId !== id) {
      throw new Error("Invalid learning task");
    }

    return firestore.runTransaction(async tx => {

      const queueRef =
        ref("athena_learning_queue", id);

      const claimRef =
        ref("athena_claims", id);

      const q = (await tx.get(queueRef)).data();
      const claim = (await tx.get(claimRef)).data();

      if (!q || !claim) {
        return { status: "missing" };
      }

      if (q.status !== "pending") {
        return { status: "skipped" };
      }

      if (
        q.knowledgeId !== id ||
        q.task !== "validate_claim" ||
        claim.knowledgeId !== id ||
        claim.verified !== false ||
        claim.knowledgeScope !== "general" ||
        claim.sharedRetrievalAllowed !== false ||
        claim.cacheEligible !== false ||

        !Number.isSafeInteger(claim.evidenceRevision) ||
        claim.evidenceRevision < 1 ||

        !Number.isSafeInteger(q.attempts) ||
        q.attempts < 0 ||
        q.attempts >= Number.MAX_SAFE_INTEGER ||

        (await tx.get(
          ref("athena_knowledge", id)
        )).exists
      ) {

        throw new Error("Learning task requires manual review");
      }

      const snapshot = await tx.get(
        firestore.collection("athena_evidence")
          .where("knowledgeId", "==", id)
          .limit(MAX_ASSESSMENT_EVIDENCE + 1)
      );

      if (snapshot.size > MAX_ASSESSMENT_EVIDENCE) {

        const now = timestamp();

        tx.update(queueRef, {
          status: "requires_manual_review",
          reason: "Evidence limit exceeded",
          assessment: deleteField(),
          assessedEvidenceRevision: deleteField(),
          updatedAt: now
        });

        tx.update(claimRef, {
          classification: "unverified",
          verificationStatus: "requires_manual_review",
          evidenceAssessment: deleteField(),
          assessedEvidenceRevision: deleteField(),
          updatedAt: now
        });

        return { status: "requires_manual_review" };
      }

      const evidence = [];

      for (const doc of snapshot.docs) {

        const e = await readAssessmentEvidence(tx, doc.id);

        if (e.evidenceId !== doc.id || e.knowledgeId !== id) {
          throw new Error("Evidence identity mismatch");
        }

        evidence.push(e);
      }

      const assessment = evaluateCorroboration(evidence);

      const now = timestamp();

      tx.update(queueRef, {

        status: assessment.eligibleForApproval
          ? "awaiting_approval"
          : "awaiting_evidence",

        assessment,

        assessedEvidenceRevision:
          claim.evidenceRevision,

        attempts: q.attempts + 1,

        lastCheckedAt: now,

        updatedAt: now
      });

      tx.update(claimRef, {

        classification: assessment.classification,

        verificationStatus: assessment.verificationStatus,

        verified: false,

        sharedRetrievalAllowed: false,

        cacheEligible: false,

        evidenceAssessment: assessment,

        assessedEvidenceRevision:
          claim.evidenceRevision,

        updatedAt: now
      });

      return assessment;

    }, { maxAttempts: 1 });
  };
}