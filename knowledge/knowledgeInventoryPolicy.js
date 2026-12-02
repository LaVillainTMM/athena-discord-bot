
import {
  isSharedKnowledgeAuthorized
} from "./knowledgeSharingPolicy.js";

export function classifyInventoryRecord(
  knowledgeId,
  record
) {

  if (!record || typeof record !== "object") {
    return "invalid_record";
  }

  if (
    record.knowledgeScope === "private" ||
    record.knowledgeScope === "restricted"
  ) {
    return "restricted";
  }

  if (
    !/^[a-f0-9]{64}$/.test(knowledgeId)
  ) {
    return "legacy_identifier";
  }

  if (
    record.knowledgeId !== knowledgeId
  ) {
    return "identity_mismatch";
  }

  if (
    record.knowledgeScope !== "general"
  ) {
    return "scope_review_required";
  }

  if (
    record.verified !== true ||
    record.verificationStatus !== "verified"
  ) {
    return "verification_required";
  }

  if (
    !isSharedKnowledgeAuthorized(record)
  ) {
    return "sharing_review_required";
  }

  return "audit_review_required";
}
