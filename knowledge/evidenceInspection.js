export { registerSourceSnapshot } from "./approvedSourceInspectionRepository.js";

// All candidate writes must occur inside the authenticated extraction transaction.
export async function registerExtractedClaims() {
  throw new Error("Direct claim registration disabled; use extractAuthorizedSnapshot");
}
