
export function classifyLegacyReview(
  record,
  unchanged
) {

  if (!record) {
    return "source_missing";
  }

  if (!unchanged) {
    return "source_changed";
  }

  if (
    ["private", "restricted"].includes(
      record.knowledgeScope
    )
  ) {
    return "restricted";
  }

  if (
    record.knowledgeScope !== "general" ||
    record.user_id ||
    record.sourceUserId
  ) {
    return "privacy_review_required";
  }

  if (typeof record.source !== "string") {
    return "evidence_discovery_required";
  }

  try {

    const url = new URL(record.source);

    if (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    ) {
      return "source_inspection_required";
    }

  } catch {}

  return "evidence_discovery_required";
}
