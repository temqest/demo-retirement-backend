import crypto from "crypto";
import express from "express";
import morgan from "morgan";
import { env } from "./config/env";
import type { DatabaseAdapter } from "./db/adapter";
import { createAuthMiddleware } from "./middleware/auth.middleware";
import { errorHandler, notFoundHandler } from "./middleware/error.middleware";
import {
  apiRateLimiter,
  corsMiddleware,
  helmetMiddleware,
  registerSecurityAuditReporter,
  wafGuard,
} from "./middleware/security.middleware";
import { createAdminRouter } from "./routes/admin.routes";
import { createAuthRouter } from "./routes/auth.routes";
import { createEmployeeRouter } from "./routes/employee.routes";
import { createHrRouter } from "./routes/hr.routes";
import { createPublicRouter } from "./routes/public.routes";
import { AdminService } from "./services/admin.service";
import { AuditService } from "./services/audit.service";
import { AuthService } from "./services/auth.service";
import { EmployeeService } from "./services/employee.service";
import { HrService } from "./services/hr.service";

export function createApp(db: DatabaseAdapter) {
  const app = express();
  const auditService = new AuditService(db);
  const authService = new AuthService(db, auditService);
  const employeeService = new EmployeeService(db, auditService);
  const hrService = new HrService(db, auditService);
  const adminService = new AdminService(db, auditService);

  const { requireAuth, requireRole, requireAdminMfa } = createAuthMiddleware(
    authService,
    auditService
  );

  registerSecurityAuditReporter(async (event) => {
    await auditService.append(event);
  });

  app.set("trust proxy", 1);
  app.use(helmetMiddleware);
  app.use(corsMiddleware);
  app.use(express.json({ limit: "256kb" }));
  app.use(express.urlencoded({ extended: false, limit: "256kb" }));

  if (env.NODE_ENV !== "test") {
    app.use(morgan("short"));
  }

  // Health endpoints are intentionally mounted before rate limiting & WAF
  // so AWS App Runner / ALB probes never hit 429 and always verify DB readiness.
  const healthHandler: express.RequestHandler = async (_req, res) => {
    try {
      const dbPing = await db.ping();
      res.status(200).json({
        status: "ok",
        service: "project-retire-backend",
        environment: env.NODE_ENV,
        databaseEngine: db.engine,
        database: {
          engine: db.engine,
          sslEnabled: db.sslEnabled,
          ok: dbPing.ok,
          latencyMs: dbPing.latencyMs,
        },
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: "degraded",
        service: "project-retire-backend",
        environment: env.NODE_ENV,
        databaseEngine: db.engine,
        database: {
          engine: db.engine,
          sslEnabled: db.sslEnabled,
          ok: false,
        },
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    }
  };

  app.get("/health", healthHandler);
  app.get("/api/v1/health", healthHandler);

  app.use("/api/v1", apiRateLimiter);
  app.use("/api/v1", wafGuard);

  const recordPreviewSignup = async (email: string) => {
    const existing = await db.queryOne<{ id: string }>(
      "SELECT id FROM preview_signups WHERE email = $1",
      [email]
    );
    if (!existing) {
      await db.execute(
        "INSERT INTO preview_signups (id, email, created_at) VALUES ($1, $2, $3)",
        [
          `pre-${crypto.randomBytes(6).toString("hex")}`,
          email,
          new Date().toISOString(),
        ]
      );
    }
  };

  app.use("/api/v1", createPublicRouter(recordPreviewSignup));
  app.use("/api/v1/auth", createAuthRouter(authService, requireAuth));
  app.use("/api/v1/employee", createEmployeeRouter(employeeService, requireAuth));
  app.use("/api/v1/hr", createHrRouter(hrService, requireAuth, requireRole));
  app.use(
    "/api/v1/admin",
    createAdminRouter(adminService, requireAuth, requireRole, requireAdminMfa)
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
