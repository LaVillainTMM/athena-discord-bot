import { admin } from "../firebase.js";

import {
  parseAuthorizedUIDs
} from "../knowledge/knowledgeAuthorizationPolicy.js";

const PROJECT_ID = "athenaai-memory";

async function main() {

  const action = process.argv[2];

  const uid = process.argv[3];

  const confirmation = process.argv[4];

  if (
    !["status", "grant", "revoke"].includes(action)
  ) {

    throw new Error(
      "Supported actions: status, grant, revoke"
    );
  }

  if (
    typeof uid !== "string" ||
    !uid.trim() ||
    uid.length > 128
  ) {

    throw new Error(
      "Valid Firebase UID required"
    );
  }

  const app = admin.app();

  const projectId =
    app.options.projectId ||
    app.options.credential?.projectId;

  if (projectId !== PROJECT_ID) {

    throw new Error(
      "Unexpected Firebase project"
    );
  }

  const auth = admin.auth();

  const account = await auth.getUser(uid);

  const allowedUIDs = parseAuthorizedUIDs(
    process.env.ATHENA_KNOWLEDGE_ADMIN_UIDS
  );

  const allowlisted =
    allowedUIDs.has(uid);

  const existingClaims = {
    ...(account.customClaims || {})
  };

  if (action === "status") {

    console.log(JSON.stringify({

      project: PROJECT_ID,

      accountExists: true,

      emailVerified:
        account.emailVerified === true,

      accountEnabled:
        account.disabled !== true,

      allowlisted,

      administratorClaim:
        existingClaims.athenaKnowledgeAdmin === true,

      approvalFeatureEnabled:
        process.env.ATHENA_KNOWLEDGE_APPROVAL === "true",

      identityRequirementsSatisfied:

        account.emailVerified === true &&

        account.disabled !== true &&

        allowlisted &&

        existingClaims.athenaKnowledgeAdmin === true

    }, null, 2));

    return;
  }

  if (confirmation !== "--confirm") {

    throw new Error(
      "Explicit --confirm argument required"
    );
  }

  if (action === "grant") {

    if (!allowlisted) {

      throw new Error(
        "UID is not in the administrator allowlist"
      );
    }

    if (
      account.disabled ||
      account.emailVerified !== true
    ) {

      throw new Error(
        "Enabled account with verified email required"
      );
    }

    await auth.setCustomUserClaims(uid, {

      ...existingClaims,

      athenaKnowledgeAdmin: true
    });

    const updated = await auth.getUser(uid);

    if (
      updated.customClaims
        ?.athenaKnowledgeAdmin !== true
    ) {

      throw new Error(
        "Administrator claim verification failed"
      );
    }

    console.log(
      "[KnowledgeAdmin] Administrator claim granted."
    );

    console.log(
      "[KnowledgeAdmin] Refresh the account ID token."
    );

    return;
  }

  if (action === "revoke") {

    delete existingClaims.athenaKnowledgeAdmin;

    await auth.setCustomUserClaims(
      uid,
      existingClaims
    );

    await auth.revokeRefreshTokens(uid);

    const updated = await auth.getUser(uid);

    if (
      updated.customClaims
        ?.athenaKnowledgeAdmin === true
    ) {

      throw new Error(
        "Administrator claim revocation failed"
      );
    }

    console.log(
      "[KnowledgeAdmin] Administrator claim revoked."
    );

    console.log(
      "[KnowledgeAdmin] Refresh tokens revoked."
    );
  }
}

main()
  .catch(error => {

    console.error(
      "[KnowledgeAdmin]",
      error.message
    );

    process.exitCode = 1;
  })
  .finally(async () => {

    await Promise.all(
      admin.apps.map(app => app.delete())
    );
  });
