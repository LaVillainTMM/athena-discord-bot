import { createHash } from "node:crypto";

export const RESEARCH_PROPOSALS = "athena_research_proposals";

export function buildResearchProposal(input) {
  if (!input || typeof input.topic !== "string" ||
      input.topic.length > 1000) {
    throw new Error("Invalid research topic");
  }

  const topic = input.topic.normalize("NFKC")
    .replace(/\s+/g, " ").trim();

  if (topic.length < 3 || topic.length > 250 ||
      /[\u0000-\u001f\u007f]/u.test(topic)) {
    throw new Error("Invalid research topic");
  }

  const origin = input.origin;
  const subjectType = input.subjectType ?? "entity";

  if (!["discord_admin", "legacy_subject"].includes(origin) ||
      !["entity", "practical"].includes(subjectType)) {
    throw new Error("Invalid research proposal routing");
  }

  const proposalId = createHash("sha256")
    .update(JSON.stringify([topic.toLowerCase(), origin, subjectType]))
    .digest("hex");

  return {
    proposalId, topic, origin, subjectType,
    status: "pending_operator_review",
    knowledgeScope: "unclassified",
    verified: false,
    sharedRetrievalAllowed: false,
    cacheEligible: false,
    automaticExecution: false,
    schemaVersion: 1
  };
}

export function createResearchIntake({ firestore, serverTimestamp }) {
  return async function submitResearchProposal(input) {
    const proposal = buildResearchProposal(input);
    const ref = firestore.collection(RESEARCH_PROPOSALS)
      .doc(proposal.proposalId);

    return firestore.runTransaction(async tx => {
      const existing = await tx.get(ref);

      if (existing.exists) {
        return {
          proposalId: proposal.proposalId,
          status: "existing",
          created: false
        };
      }

      const now = serverTimestamp();
      tx.create(ref, {
        ...proposal,
        createdAt: now,
        updatedAt: now
      });

      return {
        proposalId: proposal.proposalId,
        status: proposal.status,
        created: true
      };
    }, { maxAttempts: 1 });
  };
}
