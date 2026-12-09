// Public seed topics only. Gap targets still take priority over this fallback.
export const BREADTH_TOPICS = Object.freeze([
  "mathematics", "agriculture", "engineering", "ecology", "linguistics",
  "economics", "education", "computer science", "energy", "public history",
  "chemistry", "astronomy", "materials science", "earth science", "public health",
  "music theory", "transport safety", "public infrastructure", "geography",
  "archaeology", "ocean science", "meteorology", "physics", "public policy"
]);
const FOCUSES = ["research review", "observational evidence", "technical methods", "historical records"];
export function nextBreadthPlan(checkpoint) {
  const total = BREADTH_TOPICS.length * 20;
  const index = Number.isSafeInteger(checkpoint?.index) && checkpoint.index >= 0
    ? checkpoint.index % total : 0;
  const round = Math.floor(index / BREADTH_TOPICS.length);
  const topic = BREADTH_TOPICS[index % BREADTH_TOPICS.length];
  return { topic, offset: 5 * (round + 1),
    publicQuery: `${topic} ${FOCUSES[round % FOCUSES.length]} official report`,
    next: { index: (index + 1) % total } };
}
