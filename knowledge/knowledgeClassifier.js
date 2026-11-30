import {
  getAllSubjects,
  getSubjectHierarchy
} from "./knowledgeTaxonomy.js";

export const KNOWLEDGE_SUBJECTS =
  Object.freeze(getAllSubjects());

export const KNOWLEDGE_CLASSIFICATIONS =
  Object.freeze([
    "established_fact",
    "directly_verified",
    "strongly_supported",
    "scientific_theory",
    "hypothesis",
    "disputed",
    "unverified",
    "opinion",
    "refuted",
    "outdated"
  ]);

export function normalizeSubject(subject) {
  return getSubjectHierarchy(subject).subject;
}

export function classifyNewClaim({
  subject,
  category,
  relatedSubjects = [],
  concepts = []
} = {}) {

  const hierarchy = getSubjectHierarchy(subject);

  const subjects = [
    ...new Set([
      hierarchy.subject,
      ...(Array.isArray(relatedSubjects)
        ? relatedSubjects.map(normalizeSubject)
        : [])
    ])
  ].slice(0, 20);

  const normalizedConcepts = [
    ...new Set(
      (Array.isArray(concepts) ? concepts : [])
        .filter(item => typeof item === "string")
        .map(item => item.trim().slice(0, 150))
        .filter(Boolean)
    )
  ].slice(0, 30);

  return {
    subject: hierarchy.subject,
    domains: hierarchy.domains,
    subjects,
    concepts: normalizedConcepts,

    category: String(category || "General")
      .trim()
      .slice(0, 150) || "General",

    classification: "unverified",
    verificationStatus: "pending",
    verified: false
  };
}
