import { getEvidenceReview, reviewKnowledgeEvidence } from "../knowledge/evidenceReview.js";
import {
  classifyLegacyRecord
} from "../knowledge/legacyClassificationRepository.js";

import {
  requireKnowledgeReviewer
} from "../knowledge/knowledgeAuthorization.js";

import {
  getLegacyReviewDirectory
} from "../knowledge/legacyReviewDirectory.js";

import { approveResearchProposal } from "../knowledge/researchProposalApprovalRepository.js";

import { discoverAuthorizedTask } from "../knowledge/sourceDiscoveryRepository.js";

import { registerSourceSnapshot, approveSourceProcessing } from "../knowledge/approvedSourceInspectionRepository.js";

import { extractAuthorizedSnapshot } from "../knowledge/claimExtraction.js";

import {
  getCandidateReview,
  approveCandidatePrivacy,
  registerResearchCandidate
} from "../knowledge/claimRegistration.js";

import { listGapReviews, getGapReview } from "../knowledge/gapReviewDirectory.js";

import {
  promoteKnowledge
} from "../knowledge/knowledgeRevision.js";

import {
  authorizeKnowledgeSharing
} from "../knowledge/knowledgeDistribution.js";

import {admin,firestore} from "../firebase.js";
import {fileURLToPath} from "node:url";
import {createWorkbench, approveBatch, validId} from "../knowledge/knowledgeWorkbench.js";
import {validateSourceSnapshot} from "../knowledge/evidenceInspectionPolicy.js";
import { completion } from "../knowledge/knowledgeCompletionWorker.js";

export function registerKnowledgeAdminRoutes(app) {
  const gapRead = operation => async (req,res) => {
    res.set("Cache-Control","no-store");
    if (process.env.ATHENA_KNOWLEDGE_APPROVAL !== "true") return res.sendStatus(404);
    const match = (req.get("authorization") || "").match(/^Bearer (\S+)$/i);
    if (!match) return res.sendStatus(401);
    let reviewer;
    try { reviewer = await requireKnowledgeReviewer(match[1],"view_gap_review"); }
    catch { return res.sendStatus(403); }
    try {
      const result = await operation(req,reviewer.uid);
      return result ? res.json(result) : res.sendStatus(404);
    } catch { return res.sendStatus(503); }
  };
  const validCursor = v => v === undefined || (typeof v === "string" && /^[a-f0-9]{64}$/.test(v));
  app.get("/api/admin/knowledge/gaps", gapRead(req =>
    validCursor(req.query.after) ? listGapReviews(req.query.after) : null));
  app.get("/api/admin/knowledge/gaps/:gapId", gapRead((req,uid) =>
    validCursor(req.params.gapId) && validCursor(req.query.after)
      ? getGapReview(req.params.gapId,req.query.after,uid) : null));


  app.get("/api/admin/knowledge/completion",gapRead((req,uid)=>
    validCursor(req.query.after)?completion.queue(req.query.after,uid):null));

  const workbench=createWorkbench(firestore,()=>admin.firestore.FieldPath.documentId());
  for(const [path,file] of [["workbench","knowledgeWorkbench.html"],["workbench.js","knowledgeWorkbenchClient.js"]]){
    app.get("/api/admin/knowledge/"+path,(req,res)=>{
      if(process.env.ATHENA_KNOWLEDGE_APPROVAL!=="true")return res.sendStatus(404);
      res.set({
        "Cache-Control":"no-store",
        "Referrer-Policy":"no-referrer",
        "Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self' https://identitytoolkit.googleapis.com; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        "X-Content-Type-Options":"nosniff"
      });
      return res.sendFile(fileURLToPath(new URL(file,import.meta.url)));
    });
  }
  app.get("/api/admin/knowledge/workbench/queue",gapRead((req,uid)=>
    workbench(req.query.lane,req.query.after,uid)));
  app.get("/api/admin/knowledge/workbench/snapshot/:id",gapRead(async(req,uid)=>{
    if(!validId(req.params.id))return null;
    const s=(await firestore.collection("athena_source_snapshots").doc(req.params.id).get()).data();
    if(!s||s.snapshotId!==req.params.id||s.submittedBy!==uid||!validateSourceSnapshot(s))return null;
    return {id:s.snapshotId,content:s.content,contentHash:s.contentHash,contentURL:s.contentURL,
      rightsBasis:s.rightsBasis,contentType:s.contentType,extractionStatus:s.extractionStatus||null};
  }));
  app.post("/api/admin/knowledge/workbench/approve",async(req,res)=>{
    res.set("Cache-Control","no-store");
    if(process.env.ATHENA_KNOWLEDGE_APPROVAL!=="true"||
       process.env.ATHENA_KNOWLEDGE_ACQUISITION!=="true")return res.sendStatus(404);
    const token=(req.get("authorization")||"").match(/^Bearer (\S+)$/i)?.[1];
    if(!token)return res.sendStatus(401);
    try{
      await requireKnowledgeReviewer(token,"approve_research_proposal");
      const discover=req.body?.discoverNow===true;
      if(discover&&process.env.ATHENA_SOURCE_DISCOVERY!=="true")return res.sendStatus(404);
      return res.json(await approveBatch(req.body?.items,token,approveResearchProposal,
        discover?discoverAuthorizedTask:null));
    }catch{return res.status(409).json({error:"Batch denied or unconfirmed; inspect the queue"});}
  });

  const candidateHandler = operation => async (req, res) => {

    res.set("Cache-Control", "no-store");

    if (![
      "ATHENA_KNOWLEDGE_APPROVAL",
      "ATHENA_KNOWLEDGE_ACQUISITION",
      "ATHENA_EVIDENCE_INSPECTION",
      "ATHENA_CLAIM_EXTRACTION",
      "ATHENA_CLAIM_REGISTRATION"
    ].every(k => process.env[k] === "true")) {
      return res.status(404).json({
        error: "Endpoint not available"
      });
    }

    const match = (req.get("authorization") || "")
      .match(/^Bearer (\S+)$/i);

    if (!match) {
      return res.status(401).json({
        error: "Authentication required"
      });
    }

    try {
      return res.json(await operation(req, match[1]));
    } catch {
      return res.status(409).json({
        error: "Candidate operation denied or unconfirmed; inspect before retrying"
      });
    }
  };

  const claimPath="/api/admin/knowledge/claims/:knowledgeId";

  app.get(claimPath,candidateHandler(async(req,token)=>{

    await requireKnowledgeReviewer(
      token,"promote_knowledge"
    );

    const id=req.params.knowledgeId;

    if(!validCursor(id))
      throw Error("Invalid claim identity");

    const snapshot=await firestore
      .collection("athena_claims").doc(id).get();

    const claim=snapshot.data();

    if(
      !claim ||
      claim.knowledgeId!==id ||
      claim.knowledgeScope!=="general"
    )throw Error("Claim not available for general review");

    const evidence=await firestore
      .collection("athena_evidence")
      .where("knowledgeId","==",id)
      .limit(21).get();

    if(evidence.size>20)
      throw Error("Evidence review limit exceeded");

    return {
      knowledgeId:id,
      claim:claim.claim,
      classification:claim.classification,
      verificationStatus:claim.verificationStatus,
      revision:claim.revision??null,
      evidenceRevision:claim.evidenceRevision??null,
      assessedEvidenceRevision:claim.assessedEvidenceRevision??null,
      sharedRetrievalAllowed:claim.sharedRetrievalAllowed===true,
      evidenceIds:evidence.docs.map(d=>d.id)
    };
  }));

  app.post(claimPath+"/promote",candidateHandler((req,token)=>
    promoteKnowledge(req.params.knowledgeId,req.body,token)));

  app.post(claimPath+"/share",candidateHandler((req,token)=>
    authorizeKnowledgeSharing(req.params.knowledgeId,req.body,token)));

  const evidencePath = "/api/admin/knowledge/evidence/:evidenceId";

  app.get(evidencePath, candidateHandler(
    (req, token) => getEvidenceReview(req.params.evidenceId, token)
  ));

  app.post(evidencePath + "/review", candidateHandler(
    (req, token) => reviewKnowledgeEvidence(req.params.evidenceId, req.body, token)
  ));

  const candidatePath = "/api/admin/knowledge/candidates/:candidateId";

  app.get(
    candidatePath,
    candidateHandler(
      (req, token) => getCandidateReview(req.params.candidateId, token)
    )
  );

  app.post(
    candidatePath + "/approve-privacy",
    candidateHandler(
      (req, token) => approveCandidatePrivacy(
        req.params.candidateId, req.body, token
      )
    )
  );

  app.post(
    candidatePath + "/register",
    candidateHandler(
      (req, token) => registerResearchCandidate(
        req.params.candidateId, token
      )
    )
  );

  app.post("/api/admin/knowledge/sources/snapshots/:snapshotId/extract", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!["ATHENA_KNOWLEDGE_APPROVAL", "ATHENA_KNOWLEDGE_ACQUISITION",
          "ATHENA_EVIDENCE_INSPECTION", "ATHENA_CLAIM_EXTRACTION"]
        .every(k => process.env[k] === "true")) {
      return res.status(404).json({ error: "Endpoint not available" });
    }
    const match = (req.get("authorization") || "").match(/^Bearer (\S+)$/i);
    if (!match) return res.status(401).json({ error: "Authentication required" });
    try {
      return res.json(await extractAuthorizedSnapshot(req.params.snapshotId, match[1]));
    } catch {
      return res.status(409).json({ error: "Extraction denied or unconfirmed; inspect before retrying" });
    }
  });

  const sourceInspectionHandler = operation => async (req, res) => {

    res.set("Cache-Control", "no-store");

    if (![
      "ATHENA_KNOWLEDGE_APPROVAL",
      "ATHENA_KNOWLEDGE_ACQUISITION",
      "ATHENA_EVIDENCE_INSPECTION"
    ].every(k => process.env[k] === "true")) {

      return res.status(404).json({
        error: "Endpoint not available"
      });
    }

    const match = (req.get("authorization") || "")
      .match(/^Bearer (\S+)$/i);

    if (!match) {
      return res.status(401).json({
        error: "Authentication required"
      });
    }

    try {

      const result = await operation(req, match[1]);

      return res.json(result);

    } catch {

      return res.status(409).json({
        error: "Inspection denied or unconfirmed; inspect before retrying"
      });
    }
  };

  app.post(
    "/api/admin/knowledge/sources/snapshots",
    sourceInspectionHandler(
      (req, token) => registerSourceSnapshot(req.body, token)
    )
  );

  app.post(
    "/api/admin/knowledge/sources/snapshots/:snapshotId/approve",
    sourceInspectionHandler(
      (req, token) => approveSourceProcessing(
        req.params.snapshotId, req.body, token
      )
    )
  );

  app.post("/api/admin/knowledge/acquisition/:taskId/discover", async (req, res) => {

    res.set("Cache-Control", "no-store");

    if (![
      "ATHENA_KNOWLEDGE_APPROVAL",
      "ATHENA_KNOWLEDGE_ACQUISITION",
      "ATHENA_SOURCE_DISCOVERY"
    ].every(k => process.env[k] === "true")) {

      return res.status(404).json({
        error: "Endpoint not available"
      });
    }

    const match = (req.get("authorization") || "")
      .match(/^Bearer (\S+)$/i);

    if (!match) {
      return res.status(401).json({
        error: "Authentication required"
      });
    }

    try {

      return res.json(await discoverAuthorizedTask(
        req.params.taskId,
        match[1]
      ));

    } catch {

      return res.status(409).json({
        error: "Discovery denied or unconfirmed; inspect task before retrying"
      });
    }
  });

  app.post("/api/admin/knowledge/research/:proposalId/approve", async (req, res) => {

    res.set("Cache-Control", "no-store");

    if (process.env.ATHENA_KNOWLEDGE_APPROVAL !== "true" ||
        process.env.ATHENA_KNOWLEDGE_ACQUISITION !== "true") {
      return res.status(404).json({
        error: "Endpoint not available"
      });
    }

    const match = (req.get("authorization") || "")
      .match(/^Bearer (\S+)$/i);

    if (!match) {
      return res.status(401).json({
        error: "Authentication required"
      });
    }

    try {
      const approved=await approveResearchProposal(
        req.params.proposalId,req.body,match[1]
      );

      if(req.body?.discoverNow===true){
        try {
          const discovery=await discoverAuthorizedTask(
            approved.taskId,match[1]
          );
          return res.json({...approved,discovery});
        } catch {
          return res.json({
            ...approved,
            discoveryStatus:"not_confirmed_check_task_before_retry"
          });
        }
      }

      return res.json(approved);
    } catch {
      return res.status(403).json({
        error: "Approval denied or unconfirmed; inspect before retrying"
      });
    }
  });

  app.get(
    "/api/admin/knowledge/legacy",

    async (req, res) => {

      res.set("Cache-Control", "no-store");

      if (
        process.env.ATHENA_LEGACY_ADMIN_API
          !== "true"
      ) {

        return res.status(404).json({
          error: "Endpoint not available"
        });
      }

      const authorization =
        req.get("authorization") || "";

      const match =
        authorization.match(/^Bearer (\S+)$/i);

      if (!match) {

        return res.status(401).json({
          error: "Authentication required"
        });
      }

      try {

        await requireKnowledgeReviewer(
          match[1],
          "view_legacy_review"
        );

      } catch {

        return res.status(403).json({
          error: "Access denied"
        });
      }

      try {

        const records =
          await getLegacyReviewDirectory();

        return res.json({

          status: "authorized",

          count: records.length,

          limit: 25,

          records
        });

      } catch (error) {

        console.error(
          "[LegacyAdminAPI] Read failed:",
          error.code || "read_failed"
        );

        return res.status(503).json({
          error: "Review directory unavailable"
        });
      }
    }
  );

  app.post(
    "/api/admin/knowledge/legacy/:migrationId/classify",

    async (req, res) => {

      res.set("Cache-Control", "no-store");

      if (
        process.env.ATHENA_LEGACY_ADMIN_API
          !== "true" ||
        process.env.ATHENA_LEGACY_CLASSIFICATION
          !== "true"
      ) {

        return res.status(404).json({
          error: "Endpoint not available"
        });
      }

      const authorization =
        req.get("authorization") || "";

      const match =
        authorization.match(/^Bearer (\S+)$/i);

      if (!match) {

        return res.status(401).json({
          error: "Authentication required"
        });
      }

      try {

        await requireKnowledgeReviewer(
          match[1],
          "classify_legacy_knowledge"
        );

      } catch {

        return res.status(403).json({
          error: "Access denied"
        });
      }

      try {

        const result =
          await classifyLegacyRecord(
            match[1],
            req.params.migrationId,
            req.body
          );

        if(result.status==="evidence_preparation_required"&&
           process.env.ATHENA_KNOWLEDGE_COMPLETION==="true"){
          try{
            result.preparationStatus=await completion.prepareOne(result.migrationId);
          }catch{result.preparationStatus="deferred_to_worker";}
        }
        return res.json(result);

      } catch (error) {

        console.warn(
          "[LegacyClassification] Rejected:",
          error.code || "classification_failed"
        );

        return res.status(409).json({
          error: "Classification not completed"
        });
      }
    }
  );

}
