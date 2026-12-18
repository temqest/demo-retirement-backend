import { Router } from "express";
import { z } from "zod";
import { validateBody } from "../middleware/validate.middleware";
import { calculateRetirementProjection } from "../services/calculator.service";
import type { EmployeeService } from "../services/employee.service";

const calculatorInputsSchema = z
  .object({
    currentAge: z.number().int().min(18).max(70),
    retirementAge: z.number().int().min(19).max(75),
    currentSavings: z.number().min(0).max(100_000_000),
    monthlyContribution: z.number().min(0).max(5_000_000),
    annualReturnRate: z.number().min(0).max(25),
    targetMonthlyIncome: z.number().min(1000).max(10_000_000),
  })
  .refine((data) => data.retirementAge > data.currentAge, {
    message: "Target retirement age must be greater than current age.",
    path: ["retirementAge"],
  });

const assessmentSchema = z.object({
  answers: z.record(z.string(), z.number().int().min(0).max(20)),
});

const consentSchema = z.object({
  consent: z.boolean(),
});

export function createEmployeeRouter(
  employeeService: EmployeeService,
  requireAuth: ReturnType<
    typeof import("../middleware/auth.middleware").createAuthMiddleware
  >["requireAuth"]
) {
  const router = Router();

  router.use(requireAuth);

  router.get("/state", async (req, res) => {
    const workspace = await employeeService.getWorkspace(req.user!);
    res.json(workspace);
  });

  router.post(
    "/assessment",
    validateBody(assessmentSchema),
    async (req, res) => {
      const { answers } = req.body as z.infer<typeof assessmentSchema>;
      const workspace = await employeeService.saveAssessment(
        req.user!,
        answers
      );
      res.json(workspace);
    }
  );

  router.post(
    "/calculator/project",
    validateBody(calculatorInputsSchema),
    (req, res) => {
      const inputs = req.body as z.infer<typeof calculatorInputsSchema>;
      const projection = calculateRetirementProjection(inputs);
      res.json({ inputs, projection });
    }
  );

  router.put(
    "/calculator",
    validateBody(calculatorInputsSchema),
    async (req, res) => {
      const inputs = req.body as z.infer<typeof calculatorInputsSchema>;
      const workspace = await employeeService.saveCalculator(req.user!, inputs);
      res.json(workspace);
    }
  );

  router.post("/guides/:guideId/toggle", async (req, res) => {
    const guideId = String(req.params.guideId);
    const workspace = await employeeService.toggleGuideRead(req.user!, guideId);
    res.json(workspace);
  });

  router.post("/milestones/:milestoneId/toggle", async (req, res) => {
    const milestoneId = String(req.params.milestoneId);
    const workspace = await employeeService.toggleMilestone(
      req.user!,
      milestoneId
    );
    res.json(workspace);
  });

  router.patch(
    "/consent",
    validateBody(consentSchema),
    async (req, res) => {
      const { consent } = req.body as z.infer<typeof consentSchema>;
      const workspace = await employeeService.setCoachConsent(
        req.user!,
        consent
      );
      res.json(workspace);
    }
  );

  router.post("/reset", async (req, res) => {
    const workspace = await employeeService.resetDemoData(req.user!);
    res.json(workspace);
  });

  return router;
}
