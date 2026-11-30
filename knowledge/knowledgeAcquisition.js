
import {
  admin,
  firestore
} from "../firebase.js";

import {
  buildAcquisitionTask,
  ACQUISITION_LIMITS
} from "./knowledgeAcquisitionPolicy.js";

const COLLECTION =
  "athena_acquisition_queue";

function requireAuthorizedOperator(
  operatorId
) {
  const allowed = new Set(
    String(
      process.env.ATHENA_KNOWLEDGE_ADMIN_IDS ||
      ""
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
      "Unauthorized knowledge operator"
    );
  }

  return operatorId;
}

export async function enqueueResearchTask(
  input,
  authenticatedOperatorId
) {
  if (
    process.env.ATHENA_KNOWLEDGE_ACQUISITION
      !== "true"
  ) {
    throw new Error(
      "Knowledge acquisition is disabled"
    );
  }

  const operatorId =
    requireAuthorizedOperator(
      authenticatedOperatorId
    );

  const task = buildAcquisitionTask({
    ...input,

    origin: "authorized_manual",

    requestedBy: operatorId,

    knowledgeScope: "general"
  });

  const ref = firestore
    .collection(COLLECTION)
    .doc(task.taskId);

  const result =
    await firestore.runTransaction(
      async tx => {

        const existing =
          await tx.get(ref);

        if (existing.exists) {
          return {
            taskId: task.taskId,
            status: "existing",
            created: false
          };
        }

        const timestamp =
          admin.firestore.FieldValue
            .serverTimestamp();

        tx.set(ref, {
          ...task,
          createdAt: timestamp,
          updatedAt: timestamp
        });

        return {
          taskId: task.taskId,
          status: "pending",
          created: true
        };
      }
    );

  console.log(
    "[KnowledgeAcquisition]",
    result.status,
    result.taskId
  );

  return result;
}

export async function getPendingResearchTasks(
  authenticatedOperatorId,
  limit = ACQUISITION_LIMITS.maxTasksPerCycle
) {
  requireAuthorizedOperator(
    authenticatedOperatorId
  );

  const safeLimit = Math.max(
    1,
    Math.min(
      10,
      Math.floor(Number(limit) || 2)
    )
  );

  const snapshot = await firestore
    .collection(COLLECTION)
    .where("status", "==", "pending")
    .orderBy("priorityScore", "desc")
    .orderBy("createdAt", "asc")
    .limit(safeLimit)
    .get();

  return snapshot.docs.map(doc => ({
    ...doc.data(),
    taskId: doc.id
  }));
}

export async function cancelResearchTask(
  taskId,
  authenticatedOperatorId
) {
  const operatorId =
    requireAuthorizedOperator(
      authenticatedOperatorId
    );

  if (
    typeof taskId !== "string" ||
    !/^[a-f0-9]{64}$/.test(taskId)
  ) {
    throw new Error(
      "Invalid research task ID"
    );
  }

  const ref = firestore
    .collection(COLLECTION)
    .doc(taskId);

  return firestore.runTransaction(
    async tx => {

      const snapshot =
        await tx.get(ref);

      if (!snapshot.exists) {
        return {
          status: "missing"
        };
      }

      if (
        snapshot.data().status !==
          "pending"
      ) {
        return {
          status: "not_cancellable"
        };
      }

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      tx.update(ref, {
        status: "cancelled",
        cancelledBy: operatorId,
        cancelledAt: timestamp,
        updatedAt: timestamp
      });

      return {
        taskId,
        status: "cancelled"
      };
    }
  );
}
