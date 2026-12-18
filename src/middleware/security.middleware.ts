import cors from "cors";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env";

export type SecurityAuditReporter = (event: {
  actor: string;
  action: string;
  resource: string;
  severity: "Info" | "Warning" | "Critical";
  outcome: "Allowed" | "Blocked";
}) => Promise<void> | void;

let auditReporter: SecurityAuditReporter | null = null;

export function registerSecurityAuditReporter(
  reporter: SecurityAuditReporter
) {
  auditReporter = reporter;
}

function reportSecurityBlock(
  req: Request,
  action: string,
  severity: "Warning" | "Critical"
) {
  if (!auditReporter) return;
  const actor =
    (req as Request & { user?: { email?: string } }).user?.email ??
    `client (${req.ip || "unknown"})`;
  Promise.resolve(
    auditReporter({
      actor,
      action,
      resource: req.originalUrl || req.path,
      severity,
      outcome: "Blocked",
    })
  ).catch((err) => {
    console.error("[SecurityAuditReporter] Failed to log event:", err);
  });
}

export const helmetMiddleware = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginResourcePolicy: { policy: "cross-origin" },
});

export const corsMiddleware = cors({
  origin: (origin, callback) => {
    if (!origin) {
      callback(null, true);
      return;
    }
    if (env.corsOrigins.includes("*") || env.corsOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error(`Origin ${origin} is not permitted by CORS policy`));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
});

const WAF_PATTERNS: RegExp[] = [
  /(?:\bunion\b\s+\bselect\b|\bdrop\b\s+\btable\b|\binsert\b\s+\binto\b|\bdelete\b\s+\bfrom\b)/i,
  /(?:'\s*or\s+['"]?\d+['"]?\s*=\s*['"]?\d+|"\s*or\s+['"]?\d+['"]?\s*=\s*['"]?\d+|\bor\s+1\s*=\s*1\b|--\s*$)/i,
  /(?:<\s*script\b|javascript\s*:|on(?:error|load|click)\s*=)/i,
];

function containsMaliciousPattern(value: unknown): boolean {
  if (typeof value === "string") {
    return WAF_PATTERNS.some((pattern) => pattern.test(value));
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsMaliciousPattern(item));
  }
  if (value && typeof value === "object") {
    return Object.values(value).some((v) => containsMaliciousPattern(v));
  }
  return false;
}

export function wafGuard(req: Request, res: Response, next: NextFunction) {
  const suspicious =
    containsMaliciousPattern(req.body) ||
    containsMaliciousPattern(req.query) ||
    containsMaliciousPattern(req.params);

  if (suspicious) {
    reportSecurityBlock(req, "WAF_SQLI_XSS_PATTERN_DETECTED", "Critical");
    res.status(400).json({
      error: {
        code: "WAF_BLOCKED",
        message:
          "Request rejected by edge input security filter (malicious SQLi/XSS signature detected).",
      },
    });
    return;
  }

  next();
}

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.NODE_ENV === "test" ? 1000 : 180,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    reportSecurityBlock(req, "RATE_LIMIT_EXCEEDED", "Warning");
    res.status(429).json({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests. Please slow down and try again shortly.",
      },
    });
  },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === "test" ? 500 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    reportSecurityBlock(req, "AUTH_BRUTE_FORCE_RATE_LIMITED", "Warning");
    res.status(429).json({
      error: {
        code: "TOO_MANY_AUTH_ATTEMPTS",
        message:
          "Too many authentication attempts. Please wait before trying again.",
      },
    });
  },
});
