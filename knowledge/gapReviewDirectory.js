import { createHash } from "node:crypto";
import { admin, firestore } from "../firebase.js";
import { normalizeGapURL, normalizeDOI, createSourceId, gapPrivacyExclusion } from "./sourceDiscoveryPolicy.js";
import { buildInspectionQueue } from "./eventEvidencePolicy.js";

const hash = s => createHash("sha256").update(s).digest("hex");
const id = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const targets = firestore.collection("athena_gap_targets");
const pageSize = 25;
function provenance(key,g,r) {
  return id(key) && g && r && !gapPrivacyExclusion(r) && typeof g.topic === "string" &&
    g.topic.length <= 250 && hash(g.topic.toLowerCase()) === key &&
    r.platform === "athena_autonomous" && r.user_id === null &&
    ["unclassified","general"].includes(r.knowledgeScope) &&
    typeof r.title === "string" &&
    r.title.normalize("NFKC").replace(/\s+/g," ").trim().slice(0,250) === g.topic &&
    !!normalizeGapURL(r.source) && normalizeGapURL(r.source) === g.source;
}
async function original(g) {
  if (!g || typeof g.knowledgeId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(g.knowledgeId)) return null;
  return (await firestore.collection("athena_knowledge").doc(g.knowledgeId).get()).data();
}
function summary(key,g) {
  return {gapTargetId:key,topic:g.topic,status:g.status || "pending",
    proposalId:id(g.proposalId) ? g.proposalId : null,
    lastSearchedAt:Number.isFinite(g.lastSearchedAt) ? g.lastSearchedAt : null,
    retainedExcerpts:Array.isArray(g.evidenceIntake) ? g.evidenceIntake.length : 0,
    mediaLeadCount:Array.isArray(g.mediaLeads) ? g.mediaLeads.length : 0,
    investigationStatus:g.investigationExtractionStatus || "not_analyzed",
    verified:false,sharedRetrievalAllowed:false};
}
// Authenticated reviewer only. Cursor is the last scanned document, even
// when a page contains no eligible rows. No mutations or source requests.
export async function listGapReviews(after) {
  let q=targets.orderBy(admin.firestore.FieldPath.documentId()).limit(pageSize);
  if (after) q=q.startAfter(after);
  const page=await q.get();
  const rows=await Promise.all(page.docs.map(async doc=>{
    const g=doc.data(),r=await original(g);
    return provenance(doc.id,g,r) ? summary(doc.id,g) : null;
  }));
  return {records:rows.filter(Boolean),nextCursor:page.size===pageSize ? page.docs.at(-1).id : null};
}
// A literal archived excerpt is not an authenticated source or a verified fact.
function revisionView(doc,key,proposalId,task) {
  const r=doc.data();
  if (!r || typeof r.excerpt!=="string" || !r.excerpt.trim() || r.excerpt.length>1800 ||
      r.reviewStatus!=="pending" || r.verified!==false || r.sharedRetrievalAllowed!==false ||
      !buildInspectionQueue(r.url,[],[]).includes(r.url) || hash(r.excerpt)!==r.excerptHash ||
      hash(JSON.stringify([r.url,r.excerptHash,r.responseHash || null]))!==doc.id) return null;
  const u=new URL(r.url);
  const doi=u.hostname==="doi.org" ? normalizeDOI(r.url) : null;
  if (u.hostname==="doi.org" && !doi) return null;
  const sourceId=createSourceId({doi,url:r.url});
  const registration=task?.status==="awaiting_source_inspection" && task.proposalId===proposalId &&
    task.discoveredSourceIds?.includes(sourceId) ? {
      taskId:task.taskId,sourceId,gapTargetId:key,gapRevisionId:doc.id,expectedContentHash:r.excerptHash
    } : null;
  return {gapRevisionId:doc.id,url:r.url,sourceId,kind:r.kind || "unknown",excerpt:r.excerpt,
    excerptHash:r.excerptHash,retrievedAt:r.retrievedAt || null,registration,
    reviewStatus:"pending",verified:false,sharedRetrievalAllowed:false};
}
export async function getGapReview(key,after,uid) {
  const ref=targets.doc(key),g=(await ref.get()).data();
  if (!provenance(key,g,await original(g))) return null;
  let task=null;
  if (id(g.proposalId)) {
    const p=(await firestore.collection("athena_research_proposals").doc(g.proposalId).get()).data();
    if (p?.topic===g.topic && p.approvedBy===uid && id(p.taskId)) {
      const t=(await firestore.collection("athena_acquisition_queue").doc(p.taskId).get()).data();
      if (t?.requestedBy===uid && t.taskId===p.taskId && t.proposalId===g.proposalId &&
          Array.isArray(t.discoveredSourceIds)) task=t;
    }
  }
  let q=ref.collection("source_revisions").orderBy(admin.firestore.FieldPath.documentId()).limit(pageSize);
  if (after) q=q.startAfter(after);
  const page=await q.get();
  return {...summary(key,g),taskId:task?.taskId || null,
    revisions:page.docs.map(d=>revisionView(d,key,g.proposalId,task)).filter(Boolean),
    nextCursor:page.size===pageSize ? page.docs.at(-1).id : null,
    notice:"Unreviewed public excerpts; a registration payload is a pointer only. Existing registration, processing and evidence approval checks still apply."};
}
