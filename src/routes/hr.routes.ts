import { Router } from "express";
import { z } from "zod";
import { validateBody } from "../middleware/validate.middleware";
import type { HrService } from "../services/hr.service";

const coachingStatusSchema = z.object({
  status: z.enum(["Pending", "Scheduled", "Completed"]),
});

const createCampaignSchema = z.object({
  title: z.string().trim().min(3, "Campaign title must be at least 3 characters.").max(140),
  targetCohort: z.string().trim().min(2).max(120).default("All Employees"),
  format: z.string().trim().min(2).max(100).default("Workshop"),
  status: z.enum(["Draft", "Scheduled", "Active"]).default("Scheduled"),
  summary: z.string().trim().min(5, "Summary must be at least 5 characters.").max(600),
});

const campaignStatusSchema = z.object({
  status: z.enum(["Draft", "Scheduled", "Active"]).optional(),
});

export function createHrRouter(
  hrService: HrService,
  requireAuth: ReturnType<
    typeof import("../middleware/auth.middleware").createAuthMiddleware
  >["requireAuth"],
  requireRole: ReturnType<
    typeof import("../middleware/auth.middleware").createAuthMiddleware
  >["requireRole"]
) {
  const router = Router();

  router.use(requireAuth, requireRole("hr", "admin"));

  router.get("/overview", async (_req, res) => {
    const overview = await hrService.getOverview();
    res.json(overview);
  });

  router.get("/cohorts", async (req, res) => {
    const department =
      typeof req.query.department === "string" ? req.query.department : undefined;
    const ageBracket =
      typeof req.query.ageBracket === "string" ? req.query.ageBracket : undefined;
    const data = await hrService.getCohorts({ department, ageBracket });
    res.json(data);
  });

  router.get("/cohorts/export", async (req, res) => {
    const department =
      typeof req.query.department === "string" ? req.query.department : undefined;
    const ageBracket =
      typeof req.query.ageBracket === "string" ? req.query.ageBracket : undefined;
    const result = await hrService.exportCohortsCsv(
      { department, ageBracket },
      req.user!.email
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${result.filename}"`
    );
    res.send(result.csv);
  });

  router.get("/coaching", async (_req, res) => {
    const data = await hrService.listCoachingRequests();
    res.json(data);
  });

  router.patch(
    "/coaching/:id/status",
    validateBody(coachingStatusSchema),
    async (req, res) => {
      const id = String(req.params.id);
      const { status } = req.body as z.infer<typeof coachingStatusSchema>;
      const updated = await hrService.updateCoachingStatus(
        id,
        status,
        req.user!.email
      );
      res.json({ request: updated });
    }
  );

  router.get("/campaigns", async (_req, res) => {
    const campaigns = await hrService.listCampaigns();
    res.json({ campaigns });
  });

  router.post(
    "/campaigns",
    validateBody(createCampaignSchema),
    async (req, res) => {
      const created = await hrService.createCampaign(req.body, req.user!.email);
      res.status(201).json({ campaign: created });
    }
  );

  router.patch(
    "/campaigns/:id/status",
    validateBody(campaignStatusSchema),
    async (req, res) => {
      const id = String(req.params.id);
      const { status } = req.body as z.infer<typeof campaignStatusSchema>;
      const updated = await hrService.updateCampaignStatus(
        id,
        status,
        req.user!.email
      );
      res.json({ campaign: updated });
    }
  );

  return router;
}
