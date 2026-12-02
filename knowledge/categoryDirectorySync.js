import { workerLifecycle } from "./workerLifecycle.js";

import {
  admin,
  firestore,
  rtdb
} from "../firebase.js";

import {
  getUniversalCategories,
  getUniversalSubcategories
} from "./universalTaxonomy.js";

async function syncCategoryDirectoryInternal() {

  if (
    process.env.ATHENA_CATEGORY_SYNC !== "true"
  ) return;

  const state = firestore
    .collection("athena_worker_status")
    .doc("category_sync_v1");

  let claimed = false;

  try {

    claimed = await firestore.runTransaction(
      async tx => {

        const current = await tx.get(state);

        if (
          current.exists &&
          current.data().status !== "ready"
        ) return false;

        tx.set(state, {

          status: "running",

          automaticRetry: false,

          startedAt: admin.firestore.FieldValue
            .serverTimestamp()

        }, { merge: true });

        return true;
      },
      { maxAttempts: 1 }
    );

    if (!claimed) return;

    const categories =
      getUniversalCategories();

    const directory = {};

    const batch = firestore.batch();

    for (const { id, label } of categories) {

      const subcategories =
        getUniversalSubcategories(id);

      const record = {

        categoryId: id,

        label,

        subcategories,

        schemaVersion: 1
      };

      batch.set(
        firestore
          .collection("athena_categories")
          .doc(id),

        record,

        { merge: true }
      );

      directory[id] = {

        categoryId: id,

        label,

        schemaVersion: 1,

        subcategories: Object.fromEntries(

          subcategories.map(sub => [

            sub.id,

            {
              label: sub.label,

              children: Object.fromEntries(

                sub.children.map(child => [

                  child.id,

                  { label: child.label }

                ])
              )
            }
          ])
        )
      };
    }

    await batch.commit();

    await rtdb
      .ref("athena/knowledge/categories")
      .update(directory);

    await state.set({

      status: "completed",

      categories: categories.length,

      completedAt: admin.firestore.FieldValue
        .serverTimestamp()

    }, { merge: true });

    console.log(
      "[CategorySync] Completed:",
      categories.length
    );

  } catch (error) {

    console.error(
      "[CategorySync] Held:",
      error.code || "sync_failed"
    );

    if (claimed) {

      await state.set({

        status: "held_after_failure",

        automaticRetry: false

      }, { merge: true });
    }
  }
}


export function syncCategoryDirectory() {
    return workerLifecycle.run(
        syncCategoryDirectoryInternal,
        false
    );
}
