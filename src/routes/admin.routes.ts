import { Router } from "express";
import { AppError } from "../middleware/error.middleware";
import type { AdminService } from "../services/admin.service";
import type { AuditOutcome, AuditSeverity } from "../services/audit.service";

function parseOutcome(val: unknown): AuditOutcome | "All" {
  if (val === "Allowed" || val === "Blocked") return val;
  return "All";
}

function parseSeverity(val: unknown): AuditSeverity | "All" {
  if (val === "Info" || val === "Warning" || val === "Critical") return val;
  return "All";
}

export function createAdminRouter(
  adminService: AdminService,
  requireAuth: ReturnType<
    typeof import("../middleware/auth.middleware").createAuthMiddleware
  >["requireAuth"],
  requireRole: ReturnType<
    typeof import("../middleware/auth.middleware").createAuthMiddleware
  >["requireRole"],
  requireAdminMfa: ReturnType<
    typeof import("../middleware/auth.middleware").createAuthMiddleware
  >["requireAdminMfa"]
) {
  const router = Router();

  router.use(requireAuth, requireRole("admin"), requireAdminMfa);

  router.get("/overview", async (_req, res) => {
    const overview = await adminService.getOverview();
    res.json(overview);
  });

  router.post("/backups", async (req, res) => {
    const result = await adminService.triggerBackupSnapshot(req.user!.email);
    res.status(201).json(result);
  });

  router.get("/security", async (_req, res) => {
    const posture = await adminService.getSecurityPosture();
    res.json(posture);
  });

  router.post("/keys/:keyId/rotate", async (req, res) => {
    const keyId = String(req.params.keyId);
    const result = await adminService.rotateManagedKey(keyId, req.user!.email);
    res.json(result);
  });

  router.get("/audit-logs", async (req, res) => {
    const outcome = parseOutcome(req.query.outcome);
    const severity = parseSeverity(req.query.severity);
    const data = await adminService.getAuditLogs({ outcome, severity });
    res.json(data);
  });

  router.get("/audit-logs/export", async (req, res) => {
    const outcome = parseOutcome(req.query.outcome);
    const severity = parseSeverity(req.query.severity);
    const events = await adminService.exportAuditLogs(
      { outcome, severity },
      req.user!.email
    );
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="project-retire-audit-logs.json"'
    );
    res.send(JSON.stringify(events, null, 2));
  });

  router.delete("/audit-logs/:id", async (req, res, next) => {
    const id = String(req.params.id);
    await adminService.recordAuditDeleteAttempt(id, req.user!.email);
    next(
      new AppError(
        403,
        "AUDIT_IMMUTABLE",
        "Audit ledger is strictly append-only. Update and delete operations are denied."
      )
    );
  });

  router.get("/content", async (_req, res) => {
    const content = await adminService.getContentGovernance();
    res.json(content);
  });

  router.patch("/guides/:guideId/publish", async (req, res) => {
    const guideId = String(req.params.guideId);
    const result = await adminService.toggleGuidePublish(
      guideId,
      req.user!.email
    );
    res.json(result);
  });

  return router;
}
