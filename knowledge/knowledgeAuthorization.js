
import {
  admin
} from "../firebase.js";

import {
  parseAuthorizedUIDs,
  isAuthorizedReviewer,
  validateReviewAction
} from "./knowledgeAuthorizationPolicy.js";

export async function requireKnowledgeReviewer(
  idToken,
  action
) {

  
  validateReviewAction(action);

    const requiredFlag =
    action === "view_legacy_review"
      ? "ATHENA_LEGACY_ADMIN_API"
      : action === "classify_legacy_knowledge"
        ? "ATHENA_LEGACY_CLASSIFICATION"
        : "ATHENA_KNOWLEDGE_APPROVAL";

  if (process.env[requiredFlag] !== "true") {

    throw new Error(
      "Knowledge action disabled"
    );
  }

  if (
    typeof idToken !== "string" ||

    !idToken.trim() ||

    idToken.length > 16000
  ) {

    throw new Error(
      "Firebase authentication required"
    );
  }

  // Verify the token and check revocation.

  const identity =
    await admin.auth().verifyIdToken(
      idToken,
      true
    );

  const allowedUIDs =
    parseAuthorizedUIDs(
      process.env.ATHENA_KNOWLEDGE_ADMIN_UIDS
    );

  if (
    !isAuthorizedReviewer(
      identity,
      allowedUIDs
    )
  ) {

    throw new Error(
      "Unauthorized knowledge reviewer"
    );
  }

  // Confirm current account permissions.

  const account =
    await admin.auth().getUser(
      identity.uid
    );

  if (
    account.disabled ||

    account.emailVerified !== true ||

    account.customClaims
      ?.athenaKnowledgeAdmin !== true
  ) {

    throw new Error(
      "Reviewer permission unavailable"
    );
  }

  return Object.freeze({

    uid: identity.uid,

    action,

    authenticatedAt: Date.now()
  });
}
