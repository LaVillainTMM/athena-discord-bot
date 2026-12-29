import { createHash } from "node:crypto";
import { admin, firestore } from "../firebase.js";
import { publicGapSeed } from "../knowledge/sourceDiscoveryPolicy.js";

import {
  registerLegacyRecord
} from "../knowledge/legacyMigrationRepository.js";

const normalize = s =>
  s.normalize("NFC").replace(/\r\n?/g, "\n").trim();

const hashText = s =>
  createHash("sha256").update(normalize(s)).digest("hex");

const words = s => new Set(
  (normalize(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .slice(0, 10000)
);

function similarity(a, b) {

  const x = words(a);
  const y = words(b);

  const common = [...x].filter(w => y.has(w)).length;

  return Math.round(
    100 * common / Math.max(1, x.size + y.size - common)
  );
}

function compareContent(previous, incoming) {

  const a = normalize(previous), b = normalize(incoming);

  const x = words(a), y = words(b);

  const numbers = text =>
    new Set(text.match(/\d+(?:[.,]\d+)*/g) || []);

  const nx = numbers(a), ny = numbers(b);

  let start = 0;

  while (
    start < Math.min(a.length,b.length) &&
    a[start] === b[start]
  ) start++;

  let end = 0;

  while (
    end < Math.min(a.length,b.length)-start &&
    a[a.length-1-end] === b[b.length-1-end]
  ) end++;

  return {

    exactRaw: previous === incoming,

    exactNormalized: a === b,

    addedTermCount:
      [...y].filter(w => !x.has(w)).length,

    removedTermCount:
      [...x].filter(w => !y.has(w)).length,

    addedNumbers:
      [...ny].filter(n => !nx.has(n)).slice(0,12),

    removedNumbers:
      [...nx].filter(n => !ny.has(n)).slice(0,12),

    previousExcerpt:
      a.slice(start, Math.min(a.length-end,start+240)),

    incomingExcerpt:
      b.slice(start, Math.min(b.length-end,start+240))

  };
}

const isAcquired = d =>
  d.platform === "athena_autonomous" &&
  d.user_id === null &&
  typeof d.content === "string";

export async function storeKnowledgeResult({
  title,
  body,
  source = "autonomous",
  explanation = null
}) {

  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof body !== "string" ||
    !body.trim() ||
    typeof source !== "string"
  ) return "invalid";

  try {

    const col = firestore.collection("athena_knowledge");

    const contentHash = hashText(body);

    // Deterministic acquisition identity prevents
    // concurrent writes of the same normalized content.

    const ref = col.doc(`auto_${contentHash}`);

    const sourceKey = source.slice(0, 1000);

    const outcome = await firestore.runTransaction(async tx => {

      const direct = await tx.get(ref);

      if (
        direct.exists &&
        (
          !isAcquired(direct.data()) ||
          normalize(direct.data().content) !== normalize(body)
        )
      ) throw new Error("Content identity conflict");

      const candidates = new Map();

      if (direct.exists) {

        candidates.set(direct.id, direct);

      } else {

        const queries = [
          col.where("contentHash", "==", contentHash).limit(25),
          col.where("title", "==", title).limit(25)
        ];

        if (/^https?:\/\//i.test(sourceKey)) {

          queries.push(
            col.where("sourceKey", "==", sourceKey).limit(25)
          );
        }

        if (Buffer.byteLength(body, "utf8") <= 1400) {

          queries.push(
            col.where("content", "==", body).limit(25)
          );
        }

        for (
          const snap of await Promise.all(
            queries.map(q => tx.get(q))
          )
        ) {

          for (const doc of snap.docs) {

            if (isAcquired(doc.data())) {

              candidates.set(doc.id, doc);
            }
          }
        }
      }

      // COMPARE THE ACTUAL INFORMATION

      const compared = [...candidates.values()].map(doc => {

        const d = doc.data();

        const exact =
          normalize(d.content) === normalize(body);

        return {
          doc,
          exact,
          score: exact ? 100 : similarity(d.content, body),
          sameTitle: d.title === title,
          sameSource: d.source === source
        };
      });

      const match = compared.find(c => c.exact);

      if (match) {

        const d = match.doc.data();

        // Preserve alternate source URLs on pending records.
        // These are provenance hints, not verified evidence.

        if (
          d.verified === false &&
          d.verificationStatus === "pending" &&
          d.sharedRetrievalAllowed === false &&
          d.knowledgeScope === "unclassified" &&
          !d.approvalAuditId &&
          !d.sharingAuditId &&
          d.source !== source &&
          /^https?:\/\//i.test(source) &&
          source.length <= 4096
        ) {

          const prior = Array.isArray(d.alternateSources)
            ? d.alternateSources : [];

          if (!prior.includes(source) && prior.length < 20) {

            tx.update(match.doc.ref, {
              alternateSources: [...prior, source]
            });
          }
        }

        return {
          status: "duplicate",
          compared: compared.length,
          exact: true,
          exactRaw: d.content === body,
          matchedKnowledgeId: match.doc.id,
          sameSource: match.sameSource
        };
      }

      // DIFFERENT CONTENT IS PRESERVED FOR REVIEW

      const related = compared
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map(c => ({
          knowledgeId: c.doc.id,
          lexicalSimilarity: c.score,
          sameTitle: c.sameTitle,
          sameSource: c.sameSource,
          changes: compareContent(c.doc.data().content, body)
        }));

      const record = {

        title,
        content: body,
        source,
        sourceKey,
        contentHash,

        acquisitionComparison: {
          candidates: compared.length,
          related
        },

        verified: false,
        verificationStatus: "pending",
        knowledgeScope: "unclassified",
        sharedRetrievalAllowed: false,
        cacheEligible: false,
        migrationRequired: true,

        explanation,

        createdAt:
          admin.firestore.FieldValue.serverTimestamp(),

        platform: "athena_autonomous",
        user_id: null
      };

      const seed = publicGapSeed(record, ref.id);

      const target = seed
        ? firestore.collection("athena_gap_targets")
            .doc(seed.key)
        : null;

      // Transaction reads must precede writes.
      const existing = target
        ? await tx.get(target)
        : null;

      tx.create(ref, record);

      const queued = !!target && !existing.exists;

      if (queued) {
        tx.create(target, seed.data);
      }

      return {
        queued,
        status: "stored",
        compared: compared.length,
        exact: false,
        related
      };
    });

    console.log(
      "[KnowledgeComparison]",
      JSON.stringify({ ...outcome, ...(outcome.related ? {
        related: outcome.related.map(({ changes, ...r }) => ({
          ...r,
          addedTerms: changes.addedTermCount,
          removedTerms: changes.removedTermCount,
          numbersChanged: !!(
            changes.addedNumbers.length ||
            changes.removedNumbers.length
          )
        }))
      } : {}) })
    );

    if (outcome.status === "stored") {

      console.log(
        `[Firestore:athena_knowledge] Stored ${ref.id} (pending review)`
      );

      try {
        const registration=await registerLegacyRecord(ref.id);

        console.log(
          "[KnowledgeIntake] Migration registration:",
          registration
        );
      } catch {
        console.warn(
          "[KnowledgeIntake] Registration deferred to inventory"
        );
      }
    }

    return outcome.status;

  } catch (error) {

    console.error(
      "[Firestore:athena_knowledge] Acquisition failed:",
      error.message
    );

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

  const INTERVAL = 60_000;
  const MAX_ATTEMPTS = 2;

  let cycleNum = 0;
  let running = false;

  console.log("[Learning] Athena adaptive learning started (60s interval, max 2 candidates)");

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
        if (["stored", "duplicate", "empty", "discovered", "scheduled_wait"].includes(fact?.learningStatus)) {
          status = fact.learningStatus;
          if (status === "duplicate") duplicates++;
          break;
        }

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

        status = await storeKnowledgeResult({
          title,
          body,
          source: fact.source || "athena_autonomous"
        });

        if (status === "duplicate") {

          duplicates++;

          continue;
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
