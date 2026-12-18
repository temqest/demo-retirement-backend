import type { NextFunction, Request, Response } from "express";
import { AppError } from "./error.middleware";
import type { AuditService } from "../services/audit.service";
import type { AuthService } from "../services/auth.service";
import type { UserRole } from "../types/auth";

export function createAuthMiddleware(
  authService: AuthService,
  auditService: AuditService
) {
  const requireAuth = async (
    req: Request,
    _res: Response,
    next: NextFunction
  ) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      await auditService.append({
        actor: `anonymous (${req.ip || "unknown"})`,
        action: "UNAUTHENTICATED_API_ACCESS",
        resource: req.originalUrl || req.path,
        severity: "Warning",
        outcome: "Blocked",
      });
      next(
        new AppError(
          401,
          "UNAUTHORIZED",
          "Authentication required. Provide a Bearer JWT token."
        )
      );
      return;
    }

    const token = authHeader.slice("Bearer ".length).trim();
    try {
      req.user = authService.verifyAccessToken(token);
      next();
    } catch (err) {
      await auditService.append({
        actor: `invalid_jwt (${req.ip || "unknown"})`,
        action: "INVALID_JWT_REJECTED",
        resource: req.originalUrl || req.path,
        severity: "Warning",
        outcome: "Blocked",
      });
      next(err);
    }
  };

  const requireRole = (...allowedRoles: UserRole[]) => {
    return async (req: Request, _res: Response, next: NextFunction) => {
      if (!req.user) {
        next(new AppError(401, "UNAUTHORIZED", "Authentication required."));
        return;
      }

      if (!allowedRoles.includes(req.user.role)) {
        await auditService.append({
          actor: req.user.email,
          action: "RBAC_ACCESS_DENIED",
          resource: `${req.method} ${req.originalUrl} (role=${req.user.role}, required=${allowedRoles.join("|")})`,
          severity: "Warning",
          outcome: "Blocked",
        });
        next(
          new AppError(
            403,
            "FORBIDDEN",
            `Access denied. Role "${req.user.role}" cannot access this resource.`
          )
        );
        return;
      }

      next();
    };
  };

  const requireAdminMfa = async (
    req: Request,
    _res: Response,
    next: NextFunction
  ) => {
    if (!req.user || req.user.role !== "admin" || !req.user.mfaVerified) {
      await auditService.append({
        actor: req.user?.email ?? "anonymous",
        action: "ADMIN_MFA_REQUIRED_BLOCKED",
        resource: req.originalUrl || req.path,
        severity: "Warning",
        outcome: "Blocked",
      });
      next(
        new AppError(
          403,
          "MFA_REQUIRED",
          "MFA-verified System Admin session is required."
        )
      );
      return;
    }
    next();
  };

  return { requireAuth, requireRole, requireAdminMfa };
}
