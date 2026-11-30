export const KNOWLEDGE_TAXONOMY = Object.freeze({
  "Natural Sciences": [
    "Astronomy",
    "Biology",
    "Chemistry",
    "Earth Science",
    "Environmental Science",
    "Physics"
  ],

  "Formal Sciences": [
    "Mathematics",
    "Computer Science",
    "Logic",
    "Statistics"
  ],

  "Applied Sciences": [
    "Engineering",
    "Technology",
    "Medicine",
    "Agriculture",
    "Architecture"
  ],

  "Social Sciences": [
    "Economics",
    "Education",
    "Political Science",
    "Psychology",
    "Sociology",
    "Anthropology",
    "Geography"
  ],

  "Humanities": [
    "History",
    "Languages",
    "Law",
    "Philosophy",
    "Religion",
    "Music",
    "Art",
    "Literature"
  ],

  "Interdisciplinary Sciences": [
    "Neuroscience",
    "Materials Science",
    "Cognitive Science",
    "Information Science",
    "Environmental Engineering"
  ],

  "Unclassified": [
    "Unclassified"
  ]
});

export function getAllSubjects() {
  return [
    ...new Set(
      Object.values(KNOWLEDGE_TAXONOMY).flat()
    )
  ];
}

export function getSubjectDomains(subject) {
  const normalized = String(subject || "")
    .trim()
    .toLowerCase();

  return Object.entries(KNOWLEDGE_TAXONOMY)
    .filter(([domain, subjects]) =>
      subjects.some(
        item => item.toLowerCase() === normalized
      )
    )
    .map(([domain]) => domain);
}

export function getSubjectHierarchy(subject) {
  const canonicalSubject = getAllSubjects().find(
    item =>
      item.toLowerCase() ===
      String(subject || "").trim().toLowerCase()
  ) || "Unclassified";

  return {
    subject: canonicalSubject,
    domains: getSubjectDomains(canonicalSubject)
  };
}
