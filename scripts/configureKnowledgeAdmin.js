
import { admin } from "../firebase.js";

async function configure() {

  const uid = process.argv[2];

  if (!uid || process.argv[3] !== "--confirm") {

    throw new Error(
      "Usage: node scripts/configureKnowledgeAdmin.js UID --confirm"
    );
  }

  if (
    admin.app().options.credential === undefined
  ) {
    throw new Error(
      "Firebase credentials unavailable"
    );
  }

  const account =
    await admin.auth().getUser(uid);

  if (
    account.disabled ||
    account.emailVerified !== true
  ) {

    throw new Error(
      "Account must be enabled and email verified"
    );
  }

  await admin.auth().setCustomUserClaims(
    uid,
    {
      ...(account.customClaims || {}),

      athenaKnowledgeAdmin: true
    }
  );

  console.log(
    "[KnowledgeAdmin] Permission configured."
  );
}

configure().catch(error => {

  console.error(
    "[KnowledgeAdmin] Failed:",
    error.code || error.message
  );

  process.exitCode = 1;
});
