
import {
  admin,
  firestore
} from "../firebase.js";

import {
  INSPECTION_LIMITS,
  buildSourceSnapshot,
  validateSourceSnapshot,
  buildClaimCandidate
} from "./evidenceInspectionPolicy.js";

const COLLECTIONS = Object.freeze({
  tasks: "athena_acquisition_queue",
  sources: "athena_research_sources",
  snapshots: "athena_source_snapshots",
  candidates: "athena_claim_candidates"
});

function requireOperator(operatorId) {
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
      "Unauthorized evidence operator"
    );
  }

  return operatorId;
}

function requireId(value) {
  if (
    typeof value !== "string" ||
    !/^[a-f0-9]{64}$/.test(value)
  ) {
    throw new Error("Invalid document ID");
  }

  return value;
}

function requireInspectionEnabled() {
  if (
    process.env.ATHENA_EVIDENCE_INSPECTION
      !== "true" ||

    process.env.ATHENA_KNOWLEDGE_ACQUISITION
      !== "true"
  ) {
    throw new Error(
      "Evidence inspection disabled"
    );
  }
}

function validateTask(
  task,
  sourceId,
  operatorId
) {
  if (
    !task ||
    task.status !==
      "awaiting_source_inspection" ||

    task.knowledgeScope !== "general" ||

    task.requestedBy !== operatorId ||

    !Array.isArray(
      task.discoveredSourceIds
    ) ||

    !task.discoveredSourceIds.includes(
      sourceId
    )
  ) {
    throw new Error(
      "Source not authorized for this task"
    );
  }
}

export async function registerSourceSnapshot(
  input,
  authenticatedOperatorId
) {

  requireInspectionEnabled();

  const operatorId =
    requireOperator(
      authenticatedOperatorId
    );

  const taskId =
    requireId(input.taskId);

  const sourceId =
    requireId(input.sourceId);

  const snapshot =
    buildSourceSnapshot({
      ...input,
      sourceId,
      submittedBy: operatorId
    });

  const taskRef = firestore
    .collection(COLLECTIONS.tasks)
    .doc(taskId);

  const sourceRef = firestore
    .collection(COLLECTIONS.sources)
    .doc(sourceId);

  const snapshotRef = firestore
    .collection(COLLECTIONS.snapshots)
    .doc(snapshot.snapshotId);

  return firestore.runTransaction(
    async tx => {

      const [
        taskDoc,
        sourceDoc,
        existing
      ] = await tx.getAll(
        taskRef,
        sourceRef,
        snapshotRef
      );

      validateTask(
        taskDoc.data(),
        sourceId,
        operatorId
      );

      if (!sourceDoc.exists) {
        throw new Error(
          "Research source not found"
        );
      }

      if (existing.exists) {
        return {
          snapshotId: snapshot.snapshotId,
          status: "existing"
        };
      }

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      tx.set(snapshotRef, {
        ...snapshot,

        acquisitionTaskId: taskId,

        createdAt: timestamp,
        updatedAt: timestamp
      });

      return {
        snapshotId: snapshot.snapshotId,
        status: "pending_inspection"
      };
    }
  );
}

export async function registerExtractedClaims(
  {
    snapshotId,
    claims
  },
  authenticatedOperatorId
) {

  requireInspectionEnabled();

  const operatorId =
    requireOperator(
      authenticatedOperatorId
    );

  requireId(snapshotId);

  if (
    !Array.isArray(claims) ||
    claims.length === 0 ||
    claims.length >
      INSPECTION_LIMITS.maxClaimsPerSource
  ) {
    throw new Error(
      "Invalid claim candidate batch"
    );
  }

  const snapshotRef = firestore
    .collection(COLLECTIONS.snapshots)
    .doc(snapshotId);

  return firestore.runTransaction(
    async tx => {

      const snapshotDoc =
        await tx.get(snapshotRef);

      if (!snapshotDoc.exists) {
        throw new Error(
          "Source snapshot not found"
        );
      }

      const snapshot =
        snapshotDoc.data();

      if (
        snapshot.submittedBy !== operatorId ||
        !validateSourceSnapshot(snapshot)
      ) {
        throw new Error(
          "Snapshot authorization or integrity failed"
        );
      }

      const taskRef = firestore
        .collection(COLLECTIONS.tasks)
        .doc(
          requireId(
            snapshot.acquisitionTaskId
          )
        );

      const taskDoc =
        await tx.get(taskRef);

      validateTask(
        taskDoc.data(),
        snapshot.sourceId,
        operatorId
      );

      const candidates = [
        ...new Map(
          claims.map(claim => {

            const candidate =
              buildClaimCandidate(
                snapshot,
                claim
              );

            return [
              candidate.candidateId,
              candidate
            ];
          })
        ).values()
      ];

      const refs =
        candidates.map(candidate =>
          firestore
            .collection(COLLECTIONS.candidates)
            .doc(candidate.candidateId)
        );

      const existing =
        await tx.getAll(...refs);

      const previousIds =
        Array.isArray(snapshot.candidateIds)
          ? snapshot.candidateIds
          : [];

      const allIds = [
        ...new Set([
          ...previousIds,
          ...candidates.map(
            item => item.candidateId
          )
        ])
      ];

      if (
        allIds.length >
          INSPECTION_LIMITS.maxClaimsPerSource
      ) {
        throw new Error(
          "Snapshot claim limit exceeded"
        );
      }

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      let created = 0;

      for (
        let i = 0;
        i < candidates.length;
        i++
      ) {

        if (!existing[i].exists) {

          tx.set(refs[i], {
            ...candidates[i],

            acquisitionTaskId:
              snapshot.acquisitionTaskId,

            submittedBy: operatorId,

            createdAt: timestamp,

            updatedAt: timestamp
          });

          created++;
        }
      }

      tx.update(snapshotRef, {
        candidateIds: allIds,

        inspectionStatus:
          "claims_proposed",

        updatedAt: timestamp
      });

      return {
        snapshotId,

        status: "awaiting_claim_review",

        candidateCount: allIds.length,

        created
      };
    }
  );
}
