import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { validateBody } from "../middleware/validate.middleware";

export const PROGRAM_PILLARS = [
  {
    title: "Readiness check",
    description:
      "Answer a few plain-language questions about your age, goals, and current habits to see a clear picture of where you stand today.",
    highlight: "Takes about five minutes",
  },
  {
    title: "Guided planning",
    description:
      "Get practical next steps shaped around your life stage—whether you are starting out in your 20s, balancing family needs in your 40s, or preparing to step back.",
    highlight: "Tailored to your decade",
  },
  {
    title: "Financial learning",
    description:
      "Read short, jargon-free guides covering SSS benefits, emergency reserves, healthcare preparation, and steady long-term saving.",
    highlight: "Self-paced, zero sales pressure",
  },
];

export const FAQ_ITEMS = [
  {
    id: "who",
    question: "Who is Project Retire built for?",
    answer:
      "Project Retire is an employee financial education and retirement readiness initiative designed for working professionals at every stage of their career—from first-time savers to employees planning their final decade before retirement.",
  },
  {
    id: "privacy",
    question:
      "Will my employer or coworkers see my personal financial information?",
    answer:
      "No. Your personal salary, savings, and readiness answers remain private to you. Any workplace wellness insights are kept strictly anonymous and never tied to an individual employee.",
  },
  {
    id: "cost",
    question: "Do I have to purchase a financial product to use Project Retire?",
    answer:
      "No. Project Retire is focused on education and clarity first. You can use the readiness tools and reading guides freely, and only speak with a financial coach if and when you choose to.",
  },
];

const previewSignupSchema = z.object({
  email: z.string().trim().email("Please enter a valid work email address."),
});

export type PreviewSignupRecorder = (email: string) => Promise<void> | void;

export function createPublicRouter(recordPreviewSignup?: PreviewSignupRecorder) {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "project-retire-backend",
      environment: env.NODE_ENV,
      databaseEngine: env.isPostgres ? "postgresql" : "sqlite",
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  router.get("/public/landing", (_req, res) => {
    res.json({
      pillars: PROGRAM_PILLARS,
      faq: FAQ_ITEMS,
    });
  });

  router.post(
    "/public/preview-signup",
    validateBody(previewSignupSchema),
    async (req, res) => {
      const { email } = req.body as z.infer<typeof previewSignupSchema>;
      if (recordPreviewSignup) {
        await recordPreviewSignup(email.toLowerCase());
      }
      res.status(201).json({
        registered: true,
        email: email.toLowerCase(),
        message:
          "You're on the preview list. You can also sign in right away using your work email.",
      });
    }
  );

  return router;
}
