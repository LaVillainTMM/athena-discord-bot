import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {inspectLegacyPrivacy} from "./legacyReviewPolicy.js";
import {approvalFor,exactMetadataMatch} from "./autonomousMetadataApproval.js";

export const LEGACY_SOURCE="athena_knowledge";
export const isCanonicalId=id=>typeof id==="string"&&/^[a-f0-9]{64}$/.test(id);
export const isLegacyId=id=>typeof id==="string"&&id.trim().length>0&&
  Buffer.byteLength(id,"utf8")<=1500&&!id.includes("/")&&![".",".."].includes(id)&&!isCanonicalId(id);
export const legacyMigrationId=id=>isLegacyId(id)
  ?createHash("sha256").update(JSON.stringify([LEGACY_SOURCE,id])).digest("hex"):null;

export function validMigration(id,row){
  return isCanonicalId(id)&&row?.migrationId===id&&
    row.sourceCollection===LEGACY_SOURCE&&legacyMigrationId(row.legacyId)===id;
}

// Reopen only an untouched administrative triage after a real source change.
// Authenticated classifications and their evidence must be reviewed separately.
export function legacyRegistrationDecision(id,source,prior){
  if(!isLegacyId(id))return "invalid_id";
  if(!source?.exists||!source.updateTime)return "missing";
  const privacy=inspectLegacyPrivacy(source.data());
  if(["explicitly_restricted","user_associated","invalid_record"].includes(privacy))return "restricted";
  if(!prior)return "registered";
  if(!validMigration(legacyMigrationId(id),prior))return "identity_conflict";
  if(prior.sourceUpdatedAt&&typeof prior.sourceUpdatedAt.isEqual==="function"&&source.updateTime.isEqual(prior.sourceUpdatedAt))return "already_registered";
  if(!prior.sourceUpdatedAt||!["pending_review","triaged"].includes(prior.status)||
    prior.classificationAuditId||prior.classifiedBy||prior.classificationDecision||
    prior.proposalId||prior.preparationStatus==="proposal_prepared"||
    prior.privacyReview!=="pending"||prior.classificationReview!=="pending"||
    prior.identityReview!=="pending"||prior.evidenceReview!=="pending"||
    prior.distributionReview!=="pending"||prior.verified!==false||
    prior.sharedRetrievalAllowed!==false||prior.cacheEligible!==false||
    prior.canonicalKnowledgeId)return "changed_requires_review";
  return "source_revision_requeued";
}

// A match is limited to exact registry fields, NOT the legacy document or
// article claims. The reference ID is in the public metadata approval index.
export function legacyReferenceLink(id,m,source,registryId,registry,approval,now=Date.now()){
  if(!validMigration(id,m)||!source?.exists||!m.sourceUpdatedAt||
    !source.updateTime?.isEqual(m.sourceUpdatedAt))return {status:"source_unconfirmed"};
  if(!["pending_review","triaged","evidence_preparation_required"].includes(m.status)||
    m.verified!==false||m.sharedRetrievalAllowed!==false||m.cacheEligible!==false||
    m.canonicalKnowledgeId||m.classificationDecision==="restricted"||
    m.privacyReview==="restricted")return {status:"held"};
  const current=approvalFor(registryId,registry,now);
  if(!current||!isDeepStrictEqual(current,approval)||
    !exactMetadataMatch(source.data(),current))return {status:"not_exact_public_metadata"};
  return {status:"public_metadata_linked",patch:{
    referenceStatus:"public_metadata_linked",
    publicReferenceId:registryId,
    referenceRegistryHash:current.registryHash,
    referenceCheckedAt:current.checkedAt,
    referenceScope:"public_bibliographic_metadata_only"
  }};
}

// Requeue only already-registered claims whose evidence revision advanced.
// Existing genuine reviews, scope, approval and sharing gates stay intact.
export function staleAssessment(id,q,claim,hasCanonical,deriveId){
  if(!isCanonicalId(id)||!q||!claim||hasCanonical||q.knowledgeId!==id||
    q.task!=="validate_claim"||!["awaiting_evidence","awaiting_approval"].includes(q.status)||
    claim.knowledgeId!==id||claim.verified!==false||claim.knowledgeScope!=="general"||
    claim.sharedRetrievalAllowed!==false||claim.cacheEligible!==false||
    !["pending","requires_more_evidence","awaiting_approval","unverified"].includes(claim.verificationStatus)||
    !Number.isSafeInteger(claim.evidenceRevision)||claim.evidenceRevision<1||claim.evidenceRevision>=Number.MAX_SAFE_INTEGER||
    !Number.isSafeInteger(q.assessedEvidenceRevision)||q.assessedEvidenceRevision<1||
    q.assessedEvidenceRevision>=claim.evidenceRevision||
    !Number.isSafeInteger(q.attempts)||q.attempts<0||q.attempts>=Number.MAX_SAFE_INTEGER||
    typeof claim.claim!=="string")return false;
  try {return deriveId(claim.claim)===id;} catch{return false;}
}
