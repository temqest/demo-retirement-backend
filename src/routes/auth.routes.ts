import { Router } from "express";
import { z } from "zod";
import { authRateLimiter } from "../middleware/security.middleware";
import { validateBody } from "../middleware/validate.middleware";
import type { AuthService } from "../services/auth.service";

const loginSchema = z.object({
  email: z.string().trim().email("Please enter a valid work email address."),
  password: z.string().min(1, "Please enter your password."),
  role: z.enum(["employee", "hr", "admin"]).optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10, "Valid refreshToken is required."),
});

const logoutSchema = z.object({
  refreshToken: z.string().optional(),
});

const mfaSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "Code must be a 6-digit number."),
});

export function createAuthRouter(
  authService: AuthService,
  requireAuth: ReturnType<
    typeof import("../middleware/auth.middleware").createAuthMiddleware
  >["requireAuth"]
) {
  const router = Router();

  router.post(
    "/login",
    authRateLimiter,
    validateBody(loginSchema),
    async (req, res) => {
      const result = await authService.login(req.body);
      res.json(result);
    }
  );

  router.post(
    "/refresh",
    authRateLimiter,
    validateBody(refreshSchema),
    async (req, res) => {
      const { refreshToken } = req.body as z.infer<typeof refreshSchema>;
      const result = await authService.refresh(refreshToken);
      res.json(result);
    }
  );

  router.post("/logout", validateBody(logoutSchema), async (req, res) => {
    const { refreshToken } = req.body as z.infer<typeof logoutSchema>;
    let actorEmail: string | undefined;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith("Bearer ")) {
      try {
        actorEmail = authService.verifyAccessToken(
          authHeader.slice("Bearer ".length).trim()
        ).email;
      } catch {
        // Ignore expired token on logout
      }
    }
    await authService.logout(refreshToken, actorEmail);
    res.json({ signedOut: true });
  });

  router.get("/me", requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  router.post(
    "/mfa/verify",
    requireAuth,
    validateBody(mfaSchema),
    async (req, res) => {
      const { code } = req.body as z.infer<typeof mfaSchema>;
      const result = await authService.verifyMfa(req.user!.sub, code);
      res.json(result);
    }
  );

  return router;
}
