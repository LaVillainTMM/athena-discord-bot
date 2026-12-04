import { admin, firestore } from "../firebase.js";
import { createResearchIntake } from "./researchIntakePolicy.js";

export const submitResearchProposal = createResearchIntake({
  firestore,
  serverTimestamp: () =>
    admin.firestore.FieldValue.serverTimestamp()
});
