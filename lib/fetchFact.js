import { researchFetch } from "./researchControl.js";
// Uses Node 18+ native fetch — no external dependency needed

import { discoverCrossrefSources } from "../knowledge/sourceDiscovery.js";
import { runDueJob, DAY } from "./researchControl.js";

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
  if (gap.processed) return { learningStatus: gap.discovered ? "discovered" : "empty" };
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
  return { learningStatus: space.result?.stored ? "stored" : "empty" };
}
