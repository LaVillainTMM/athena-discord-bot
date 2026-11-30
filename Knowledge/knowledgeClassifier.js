export const KNOWLEDGE_SUBJECTS = Object.freeze([
  "Astronomy",
  "Biology",
  "Chemistry",
  "Computer Science",
  "Earth Science",
  "Economics",
  "Education",
  "Engineering",
  "Environmental Science",
  "Geography",
  "History",
  "Languages",
  "Law",
  "Mathematics",
  "Medicine",
  "Music",
  "Neuroscience",
  "Philosophy",
  "Physics",
  "Political Science",
  "Psychology",
  "Religion",
  "Sociology",
  "Technology",
  "Unclassified"
]);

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
  const input = String(subject || "")
    .trim()
    .toLowerCase();

  return KNOWLEDGE_SUBJECTS.find(
    item => item.toLowerCase() === input
  ) || "Unclassified";
}

export function classifyNewClaim({
  subject,
  category
} = {}) {
  return {
    subject: normalizeSubject(subject),
    category: String(category || "General")
      .trim()
      .slice(0, 150),
    classification: "unverified",
    verificationStatus: "pending",
    verified: false
  };
}
