import {publicGapSeed} from "./sourceDiscoveryPolicy.js";

export function inspectLegacyPrivacy(record) {

  if (
    !record ||
    typeof record !== "object" ||
    Array.isArray(record)
  ) {
    return "invalid_record";
  }

  if (
    ["private", "restricted"].includes(
      record.knowledgeScope
    )
  ) {
    return "explicitly_restricted";
  }

  if (
    record.owner || record.ownerId || record.author_id ||
    record.discord_user_id || record.athenaUserId || record.source_user_id ||
    record.userAssociated ||
    record.user_id ||
    record.sourceUserId ||
    record.userId ||
    record.discordUserId ||
    record.athena_user_id ||
    (
      typeof record.source === "string" &&
      /^user:/i.test(record.source.trim())
    )
  ) {
    return "user_associated";
  }

  if (!record.knowledgeScope) {
    return "missing_scope";
  }

  if (record.knowledgeScope !== "general") {
    return "unclassified_scope";
  }

  return "general_scope_declared";
}


export function classifyLegacyReview(
  record,
  unchanged,legacyId
) {

  if (!record) {
    return "source_missing";
  }

  if (!unchanged) {
    return "source_changed";
  }

  const privacy =
    inspectLegacyPrivacy(record);

  if (privacy === "explicitly_restricted") {
    return "restricted";
  }

  if (privacy === "unclassified_scope"&&publicGapSeed(record,legacyId)) {
    return "public_source_lead_preparation";
  }

  if (privacy !== "general_scope_declared") {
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
