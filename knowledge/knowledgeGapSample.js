export const GAP_BATCH_SIZE = 10;

export async function collectAuthorizedGapSample(ids, verify) {
  if (!Array.isArray(ids) || ids.length > GAP_BATCH_SIZE ||
      typeof verify !== "function") {
    throw new Error("Invalid gap sample input");
  }

  const sample = [];

  for (const id of new Set(ids)) {
    if (typeof id !== "string" ||
        !/^[a-f0-9]{64}$/.test(id)) continue;

    const decision = await verify(id);

    if (decision?.authorized === false) continue;

    const record = decision?.record;

    if (decision?.authorized !== true ||
        record?.knowledgeId !== id) {
      throw new Error("Unconfirmed gap sample authorization");
    }

    if (typeof record.title !== "string" ||
        !record.title.trim() ||
        typeof record.content !== "string" ||
        !record.content.trim()) continue;

    sample.push({
      title: record.title.slice(0, 180),
      body: record.content.slice(0, 280)
    });
  }

  return sample;
}

function text(value, limit) {
  return typeof value === "string"
    ? value.trim().slice(0, limit)
    : "";
}

export function normalizeGapReport(report) {
  const clusters = Array.isArray(report?.clusters)
    ? report.clusters
    : [];

  return {
    clusters: clusters.slice(0, 6)
      .filter(c => c && typeof c === "object")
      .map(c => ({
        cluster: text(c.cluster, 120),
        summary: text(c.summary, 500),

        gaps: (Array.isArray(c.gaps) ? c.gaps : [])
          .slice(0, 3)
          .filter(g => g && typeof g === "object")
          .map(g => ({
            gapType: text(g.gapType, 100),
            description: text(g.description, 500),
            researchTopic: text(g.researchTopic, 250),
            subjectType: g.subjectType === "entity"
              ? "entity"
              : "practical"
          }))
      }))
  };
}
