import { researchFetch } from "./researchControl.js";
// Uses Node 18+ native fetch — no external dependency needed

import { discoverCrossrefSources, discoverDirectWebSources } from "../knowledge/sourceDiscovery.js";
import { buildInspectionQueue } from "../knowledge/eventEvidencePolicy.js";
import { nextBreadthPlan } from "../knowledge/breadthExpansionPolicy.js";
import { runDueJob, runDirectWebJob, HOUR, DAY } from "./researchControl.js";

async function expandBreadth() {
  const result = await runDueJob("breadth_expansion_v1", HOUR, async (checkpoint, save) => {
    const plan = nextBreadthPlan(checkpoint);
    try {
      // Alternate pages of public scholarly metadata; optional direct public
      // web discovery uses the reserved background search allowance.
      let sources = [], scholarlyFailure = null, webCompleted = false;
      try { sources = await discoverCrossrefSources(plan.topic, 5, plan.offset); }
      catch (err) { scholarlyFailure = err; console.warn("[BreadthExpansion] Scholarly discovery unavailable"); }
      let web = [];
      if (process.env.ATHENA_BRAVE_SEARCH_API_KEY) {
        try {
          const found = await runDirectWebJob("background", async () => ({
            sources: await discoverDirectWebSources(plan.publicQuery, 3)
          }));
          web = found.result?.sources || [];
          webCompleted = found.status === "completed";
        } catch { console.warn("[BreadthExpansion] Optional web discovery unavailable"); }
      }
      if (scholarlyFailure && !webCompleted) throw scholarlyFailure;
      const { storeKnowledgeResult } = await import("./knowledgeUpdater.js");
      let stored = 0, duplicate = 0, skipped = 0;
      for (const s of [...sources, ...web]) {
        // Store only eligible public leads, never promote metadata into facts.
        if (!buildInspectionQueue(s.url, [], []).includes(s.url)) { skipped++; continue; }
        const body = s.provider === "public_web"
          ? `Public source discovery metadata (not verified claims): ${s.title}\nPublisher: ${s.publisher}\nURL: ${s.url}`
          : `Publication metadata (not verified claims): ${s.title}\nPublisher: ${s.publisher}\nYear: ${s.publishedYear ?? "unknown"}`;
        const status = await storeKnowledgeResult({ title: s.title, body, source: s.url,
          explanation: "Public discovery metadata; inspect and review before factual use" });
        if (status === "stored") stored++;
        else if (status === "duplicate") duplicate++;
        else throw new Error("Expansion metadata write failed");
      }
      console.log("[BreadthExpansion]", JSON.stringify({topic:plan.topic, offset:plan.offset,
        candidates:sources.length+web.length, stored, duplicate, skipped}));
      return { stored, duplicate, checkpoint:plan.next };
    } catch (err) {
      // A failed provider must not starve every later topic. Retain the next
      // cursor, but mark the job incomplete, not successfully researched.
      await save(plan.next);
      throw err;
    }
  });
  if (result.status !== "completed") return { learningStatus: "scheduled_wait" };
  return { learningStatus: result.result.stored ? "stored" : result.result.duplicate ? "duplicate" : "empty" };
}

/* Track which article IDs have already been returned this session */
const seenIds = new Set();

const articleKey = a =>
  JSON.stringify([a.id, a.title, a.summary, a.url]);

/* Cycle counter — alternates between space news, regional news, and a wider
   topic pool so every cycle pulls something different. */
let cycle = 0;

async function fetchSpaceNews() {
  try {
    const offset = Math.floor(Math.random() * 50);
    const res = await researchFetch(
      `https://api.spaceflightnewsapi.net/v4/articles/?limit=20&offset=${offset}`,
      { signal: AbortSignal.timeout(15000) }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const data = await res.json();
    if (!data.results?.length) return null;

    const article = data.results.find(
      a => a.id != null && !seenIds.has(articleKey(a))
    );

    if (!article) return null;
    seenIds.add(articleKey(article));
    if (seenIds.size > 200) {
      const ids = [...seenIds].slice(0, 100);
      ids.forEach(id => seenIds.delete(id));
    }

    return {
      title:    article.title,
      content:  article.summary,
      source:   article.url,
      verified: true,
    };
  } catch (err) {
    console.warn("[FetchFact:Space]", err.message);
    throw err;
  }
}

const subjects = ["mathematics", "agriculture", "engineering", "ecology", "linguistics", "economics", "education", "computer science", "energy", "public history", "chemistry", "astronomy", "materials science", "earth science", "public health", "music theory"];
export async function fetchFact() {
  // Give the persistent gap queue priority over general source discovery.
  const { researchTargets } = await import("./knowledgeGapAnalyzer.js");
  const gap = await researchTargets();
  if (gap.discovered) return { learningStatus: "discovered" };
  // Walk distinct subjects rather than repeatedly selecting exhausted ones.
  // Bound scheduler reads to four per cycle and make at most one due discovery.
  for (let i = 0; i < 4; i++) {
    const subject = subjects[cycle++ % subjects.length];
    const result = await runDueJob("breadth_" + subject.replace(/ /g, "_"), DAY, async () => {
    const sources = await discoverCrossrefSources(subject, 5);
    const { storeKnowledgeResult } = await import("./knowledgeUpdater.js");
    let stored = 0;
    for (const s of sources) {
      const status = await storeKnowledgeResult({ title: s.title, body: `Publication metadata (not verified claims): ${s.title}\nPublisher: ${s.publisher}\nYear: ${s.publishedYear ?? "unknown"}`, source: s.url, explanation: "Public scholarly discovery metadata" });
      if (!["stored", "duplicate"].includes(status)) throw new Error("Metadata write failed");
      if (status === "stored") stored++;
    }
    return { count: sources.length, stored };
  });
    if (result.status === "completed") return { learningStatus: result.result.stored ? "stored" : result.result.count ? "duplicate" : "empty" };
  }
  const space = await runDueJob("breadth_space_news", DAY, async () => {
    const article = await fetchSpaceNews();
    if (!article) return { stored: false };
    const { storeKnowledgeResult } = await import("./knowledgeUpdater.js");
    const status = await storeKnowledgeResult({ title: article.title, body: article.content, source: article.source });
    if (!["stored", "duplicate"].includes(status)) throw new Error("Space metadata write failed");
    return { stored: status === "stored" };
  });
  if (space.result?.stored) return { learningStatus: "stored" };
  return expandBreadth();
}
