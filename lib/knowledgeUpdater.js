import { verifyKnowledge } from "./verifyKnowledge.js";
import { admin, firestore } from "../firebase.js";

/* Detailed internal result; public callers retain their boolean API. */
async function storeKnowledgeResult({
  title,
  body,
  source = "autonomous",
    verified = false,
  explanation = null
}) {
  if (!title || !body) {
    console.log("[Firestore:athena_knowledge] Skipped — missing title or body");
    return "invalid";
  }

  try {
    /* Deduplicate — skip if an entry with this exact title already exists */
    const existing = await firestore.collection("athena_knowledge")
      .where("title", "==", title)
      .limit(1)
      .get();

    if (!existing.empty) {
      console.log(`[Firestore:athena_knowledge] Skipped (title dup): "${title}"`);
      return "duplicate";
    }

    /* ── Source dedupe — Firestore caps indexed string fields at ~1500 bytes,
       and Gemini's grounding-redirect URLs routinely exceed 2000 chars, which
       was failing ~30% of stores with INVALID_ARGUMENT. We compute a short
       sourceKey (truncated to 1000 chars) and dedupe on THAT, while keeping
       the full URL in the `source` field for display/citation. */
    const sourceKey = source && source.length > 1000 ? source.substring(0, 1000) : source;
    if (sourceKey && sourceKey.startsWith("http")) {
      const bySource = await firestore.collection("athena_knowledge")
        .where("sourceKey", "==", sourceKey)
        .limit(1)
        .get();

      if (!bySource.empty) {
        console.log(`[Firestore:athena_knowledge] Skipped (source dup): ${sourceKey.substring(0, 80)}...`);
        return "duplicate";
      }
    }

    const ref = await firestore.collection("athena_knowledge").add({
      title,
      content: body,
      source,
      sourceKey,
            verified: false,
      verificationStatus: "pending",
      knowledgeScope: "unclassified",
      sharedRetrievalAllowed: false,
      cacheEligible: false,
      migrationRequired: true,
      explanation,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      platform: "athena_autonomous",
      user_id: null
    });

    console.log(`[Firestore:athena_knowledge] Stored ${ref.id} — "${title}"`);

    /* ── Spawn a deep-research dossier on the subjects in this fact ──
       Dynamic import avoids the circular dep (deepResearch → storeNewKnowledge).
       Skip when the entry IS itself a deep-research result, otherwise we'd
       infinitely recurse on every Person/Place/Thing forever. */
        // Legacy records must undergo review
    // before initiating further research.

    return "stored";
  } catch (error) {
    console.error(`[Firestore:athena_knowledge] storeNewKnowledge FAILED for "${title}":`, error.message);
    return "failed";
  }
}

/* Preserve the existing boolean contract for all other workers. */
export async function storeNewKnowledge(entry) {
  return (await storeKnowledgeResult(entry)) === "stored";
}

export function startAutonomousLearning(fetchFact) {
  if (typeof fetchFact !== "function") {
    throw new Error("fetchFact must be a function");
  }

  const recentlySeen = new Set();
  const MAX_SEEN = 200;
  const INTERVAL = 60_000;
  const MAX_ATTEMPTS = 2;

  let cycleNum = 0;
  let running = false;

  console.log("[Learning] Athena adaptive learning started (60s interval, max 2 candidates)");

  function remember(title) {
    recentlySeen.add(title);

    if (recentlySeen.size > MAX_SEEN) {
      recentlySeen.delete(
        recentlySeen.values().next().value
      );
    }
  }

  setInterval(async () => {

    if (running) {
      console.log(
        "[Learning] Previous cycle still running; skipping tick"
      );
      return;
    }

    running = true;

    const cycle = ++cycleNum;

    let attempts = 0;
    let duplicates = 0;
    let status = "empty";

    try {

      for (let i = 0; i < MAX_ATTEMPTS; i++) {

        attempts++;

        const fact = await fetchFact();

        if (!fact) {
          status = "empty";
          break;
        }

        const title = fact.title;
        const body = fact.content;

        if (
          typeof title !== "string" ||
          !title.trim() ||
          typeof body !== "string" ||
          !body.trim()
        ) {
          status = "invalid";
          break;
        }

        if (recentlySeen.has(title)) {
          duplicates++;
          status = "duplicate";
          continue;
        }

        status = await storeKnowledgeResult({
          title,
          body,
          source: fact.source || "athena_autonomous"
        });

        if (status === "duplicate") {

          remember(title);
          duplicates++;

          continue;
        }

        if (status === "stored") {
          remember(title);
        }

        // Do not retry failed or invalid writes
        // within this cycle.

        break;
      }

    } catch (error) {

      status = "failed";

      console.warn(
        `[Learning] Cycle ${cycle}: ${error.message}`
      );

    } finally {

      console.log(
        "[Learning] Cycle",
        cycle,
        JSON.stringify({
          status,
          attempts,
          duplicates
        })
      );

      running = false;
    }

  }, INTERVAL);
}
