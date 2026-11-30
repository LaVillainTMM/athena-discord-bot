import {
  admin,
  firestore
} from "../firebase.js";

import {
  discoverResearchSources
} from "./sourceDiscovery.js";

import {
  buildSourceCandidate,
  deduplicateSources
} from "./sourceDiscoveryPolicy.js";

const SOURCE_COLLECTION =
  "athena_research_sources";

const TASK_COLLECTION =
  "athena_acquisition_queue";

export async function discoverAuthorizedTask(
  taskId,
  authenticatedOperatorId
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
    typeof authenticatedOperatorId !== "string" ||
    !allowed.has(authenticatedOperatorId)
  ) {
    throw new Error(
      "Unauthorized research operator"
    );
  }

  if (
    process.env.ATHENA_KNOWLEDGE_ACQUISITION
      !== "true" ||
    process.env.ATHENA_SOURCE_DISCOVERY
      !== "true"
  ) {
    return {
      status: "disabled"
    };
  }

  if (
    typeof taskId !== "string" ||
    !/^[a-f0-9]{64}$/.test(taskId)
  ) {
    throw new Error(
      "Invalid research task ID"
    );
  }

  const taskRef = firestore
    .collection(TASK_COLLECTION)
    .doc(taskId);

  const snapshot =
    await taskRef.get();

  if (!snapshot.exists) {
    return {
      status: "missing"
    };
  }

  const task = snapshot.data();

  if (
    task.status !== "pending" ||
    task.knowledgeScope !== "general" ||
    task.requestedBy !== authenticatedOperatorId
  ) {
    return {
      status: "not_eligible"
    };
  }

  const result =
    await discoverResearchSources(task);

  if (result.status !== "discovered") {
    return {
      status: result.status,
      sourceCount: 0
    };
  }

  const sources = deduplicateSources(
    result.sources.map(source =>
      buildSourceCandidate(source)
    ),
    task.maxSources
  );

  const refs = sources.map(source =>
    firestore
      .collection(SOURCE_COLLECTION)
      .doc(source.sourceId)
  );

  return firestore.runTransaction(
    async tx => {

      const current =
        await tx.get(taskRef);

      if (
        !current.exists ||
        current.data().status !== "pending" ||
        current.data().knowledgeScope !== "general" ||
        current.data().requestedBy !== authenticatedOperatorId ||
        current.data().topic !== task.topic ||
        current.data().objective !== task.objective ||
        current.data().subject !== task.subject
      ) {
        return {
          status: "task_changed"
        };
      }

      const existing = await tx.getAll(
        ...refs
      );

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      for (let i = 0; i < sources.length; i++) {
        if (!existing[i].exists) {
          tx.set(refs[i], {
            ...sources[i],
            discoveredAt: timestamp,
            updatedAt: timestamp
          });
        }
      }

      tx.update(taskRef, {
        status: "awaiting_source_inspection",

        discoveredSourceIds:
          sources.map(source =>
            source.sourceId
          ),

        sourceCount: sources.length,

        discoveryCompletedAt: timestamp,

        updatedAt: timestamp
      });

      return {
        taskId,

        status:
          "awaiting_source_inspection",

        sourceCount: sources.length
      };
    }
  );
}
