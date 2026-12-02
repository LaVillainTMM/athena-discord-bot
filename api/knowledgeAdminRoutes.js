
import {
  requireKnowledgeReviewer
} from "../knowledge/knowledgeAuthorization.js";

import {
  getLegacyReviewDirectory
} from "../knowledge/legacyReviewDirectory.js";

export function registerKnowledgeAdminRoutes(app) {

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
}
