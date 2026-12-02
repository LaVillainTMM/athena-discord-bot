
import {
  firestore
} from "../firebase.js";

import {
  getUniversalCategories,
  getUniversalSubcategories
} from "./universalTaxonomy.js";

export async function initializeCategoryDirectory() {

  const batch = firestore.batch();

  const collection = firestore
    .collection("athena_categories");

  const categories =
    getUniversalCategories();

  for (const category of categories) {

    const subcategories =
      getUniversalSubcategories(
        category.id
      );

    batch.set(
      collection.doc(category.id),

      {
        categoryId: category.id,

        label: category.label,

        subcategories,

        schemaVersion: 1
      },

      {
        merge: true
      }
    );
  }

  await batch.commit();

  return {
    status: "initialized",
    categories: categories.length
  };
}
