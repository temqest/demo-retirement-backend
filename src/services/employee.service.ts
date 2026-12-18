import type { DatabaseAdapter } from "../db/adapter";
import { DEFAULT_CALCULATOR_INPUTS } from "../db/seed";
import { decryptJson, encryptJson } from "../lib/crypto";
import { AppError } from "../middleware/error.middleware";
import type { AuthenticatedUser } from "../types/auth";
import {
  ACTION_MILESTONES,
  ASSESSMENT_QUESTIONS,
  getReadinessTier,
  scoreAssessmentAnswers,
  type ReadinessTier,
} from "./assessment.service";
import type { AuditService } from "./audit.service";
import {
  calculateRetirementProjection,
  type CalculatorInputs,
  type RetirementProjection,
} from "./calculator.service";

interface DbEmployeeProfileRow {
  user_id: string;
  assessment_answers_enc: string | null;
  assessment_score: number | null;
  assessment_completed_at: string | null;
  calculator_enc: string;
  read_guide_ids_json: string;
  completed_action_ids_json: string;
  coach_consent: number;
  updated_at: string;
  [key: string]: unknown;
}

interface DbLearningGuideRow {
  id: string;
  title: string;
  category: string;
  read_minutes: number;
  summary: string;
  takeaways_json: string;
  sections_json: string;
  published: number;
  [key: string]: unknown;
}

export interface LearningGuideDto {
  id: string;
  title: string;
  category: string;
  readMinutes: number;
  summary: string;
  takeaways: string[];
  sections: { heading: string; body: string }[];
  published: boolean;
}

export interface EmployeeStateDto {
  assessmentAnswers: Record<string, number>;
  assessmentScore: number | null;
  assessmentCompletedAt: string | null;
  calculator: CalculatorInputs;
  readGuideIds: string[];
  completedActionIds: string[];
  coachConsent: boolean;
}

export interface EmployeeWorkspaceResponse {
  user: AuthenticatedUser;
  state: EmployeeStateDto;
  readinessTier: ReadinessTier | null;
  projection: RetirementProjection;
  publishedGuides: LearningGuideDto[];
  questions: typeof ASSESSMENT_QUESTIONS;
  milestones: typeof ACTION_MILESTONES;
}

function formatShortDate(date: Date = new Date()): string {
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export class EmployeeService {
  constructor(
    private readonly db: DatabaseAdapter,
    private readonly auditService: AuditService
  ) {}

  private async ensureProfileRow(userId: string): Promise<DbEmployeeProfileRow> {
    let row = await this.db.queryOne<DbEmployeeProfileRow>(
      "SELECT * FROM employee_profiles WHERE user_id = $1",
      [userId]
    );
    if (!row) {
      const now = new Date().toISOString();
      await this.db.execute(
        `INSERT INTO employee_profiles
          (user_id, assessment_answers_enc, assessment_score, assessment_completed_at, calculator_enc, read_guide_ids_json, completed_action_ids_json, coach_consent, updated_at)
         VALUES ($1, NULL, NULL, NULL, $2, '[]', '[]', 0, $3)`,
        [userId, encryptJson(DEFAULT_CALCULATOR_INPUTS), now]
      );
      row = (await this.db.queryOne<DbEmployeeProfileRow>(
        "SELECT * FROM employee_profiles WHERE user_id = $1",
        [userId]
      ))!;
    }
    return row;
  }

  private hydrateState(row: DbEmployeeProfileRow): EmployeeStateDto {
    const assessmentAnswers = row.assessment_answers_enc
      ? decryptJson<Record<string, number>>(row.assessment_answers_enc)
      : {};
    const calculator = row.calculator_enc
      ? {
          ...DEFAULT_CALCULATOR_INPUTS,
          ...decryptJson<Partial<CalculatorInputs>>(row.calculator_enc),
        }
      : { ...DEFAULT_CALCULATOR_INPUTS };

    return {
      assessmentAnswers,
      assessmentScore:
        row.assessment_score === null || row.assessment_score === undefined
          ? null
          : Number(row.assessment_score),
      assessmentCompletedAt: row.assessment_completed_at,
      calculator,
      readGuideIds: JSON.parse(row.read_guide_ids_json || "[]") as string[],
      completedActionIds: JSON.parse(
        row.completed_action_ids_json || "[]"
      ) as string[],
      coachConsent: Boolean(row.coach_consent),
    };
  }

  private async listPublishedGuides(): Promise<LearningGuideDto[]> {
    const rows = await this.db.query<DbLearningGuideRow>(
      "SELECT * FROM learning_guides WHERE published = 1 ORDER BY sort_order ASC"
    );
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      readMinutes: Number(row.read_minutes),
      summary: row.summary,
      takeaways: JSON.parse(row.takeaways_json) as string[],
      sections: JSON.parse(row.sections_json) as {
        heading: string;
        body: string;
      }[],
      published: Boolean(row.published),
    }));
  }

  private async syncLiveCoachingRequest(
    user: AuthenticatedUser,
    state: EmployeeStateDto
  ): Promise<void> {
    const reqId = `req-live-${user.sub}`;
    const now = new Date().toISOString();

    if (!state.coachConsent) {
      await this.db.execute(
        "UPDATE coaching_requests SET active = 0, updated_at = $1 WHERE id = $2",
        [now, reqId]
      );
      return;
    }

    const score = state.assessmentScore ?? 65;
    const tier = getReadinessTier(score);
    const talkingPoints = [
      ...tier.recommendations.slice(0, 2),
      "Synced live from the Employee Dashboard consent toggle — raw salary and exact balances remain hidden.",
    ];
    const requestedAt = state.assessmentCompletedAt ?? "Just now";

    const existing = await this.db.queryOne<{ id: string }>(
      "SELECT id FROM coaching_requests WHERE id = $1",
      [reqId]
    );

    if (existing) {
      await this.db.execute(
        `UPDATE coaching_requests
         SET masked_code = $1,
             department = $2,
             age_bracket = $3,
             readiness_score = $4,
             readiness_tier = $5,
             requested_at = $6,
             talking_points_json = $7,
             active = 1,
             updated_at = $8
         WHERE id = $9`,
        [
          user.maskedCode,
          user.department,
          user.ageBracket,
          score,
          tier.label,
          requestedAt,
          JSON.stringify(talkingPoints),
          now,
          reqId,
        ]
      );
    } else {
      await this.db.execute(
        `INSERT INTO coaching_requests
          (id, employee_user_id, masked_code, department, age_bracket, readiness_score, readiness_tier, primary_topic, requested_at, status, talking_points_json, is_live_employee_sync, active, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Pending', $10, 1, 1, $11)`,
        [
          reqId,
          user.sub,
          user.maskedCode,
          user.department,
          user.ageBracket,
          score,
          tier.label,
          "Opted in via Employee Privacy & Settings",
          requestedAt,
          JSON.stringify(talkingPoints),
          now,
        ]
      );
    }
  }

  async getWorkspace(
    user: AuthenticatedUser
  ): Promise<EmployeeWorkspaceResponse> {
    const row = await this.ensureProfileRow(user.sub);
    const state = this.hydrateState(row);
    const publishedGuides = await this.listPublishedGuides();
    const projection = calculateRetirementProjection(state.calculator);
    const readinessTier =
      state.assessmentScore !== null
        ? getReadinessTier(state.assessmentScore)
        : null;

    return {
      user,
      state,
      readinessTier,
      projection,
      publishedGuides,
      questions: ASSESSMENT_QUESTIONS,
      milestones: ACTION_MILESTONES,
    };
  }

  async saveAssessment(
    user: AuthenticatedUser,
    answers: Record<string, number>
  ): Promise<EmployeeWorkspaceResponse> {
    const { sanitizedAnswers, score } = scoreAssessmentAnswers(answers);
    const row = await this.ensureProfileRow(user.sub);
    const current = this.hydrateState(row);

    const completedAt = formatShortDate();
    const completedActionIds = current.completedActionIds.includes(
      "complete_assessment"
    )
      ? current.completedActionIds
      : [...current.completedActionIds, "complete_assessment"];

    await this.db.execute(
      `UPDATE employee_profiles
       SET assessment_answers_enc = $1,
           assessment_score = $2,
           assessment_completed_at = $3,
           completed_action_ids_json = $4,
           updated_at = $5
       WHERE user_id = $6`,
      [
        encryptJson(sanitizedAnswers),
        score,
        completedAt,
        JSON.stringify(completedActionIds),
        new Date().toISOString(),
        user.sub,
      ]
    );

    const updatedWorkspace = await this.getWorkspace(user);
    if (updatedWorkspace.state.coachConsent) {
      await this.syncLiveCoachingRequest(user, updatedWorkspace.state);
    }

    await this.auditService.append({
      actor: user.email,
      action: "ASSESSMENT_SUBMITTED",
      resource: `rds.employee_profiles (encrypted AES-256-GCM)`,
      severity: "Info",
      outcome: "Allowed",
    });

    return updatedWorkspace;
  }

  async saveCalculator(
    user: AuthenticatedUser,
    inputs: CalculatorInputs
  ): Promise<EmployeeWorkspaceResponse> {
    const row = await this.ensureProfileRow(user.sub);
    const current = this.hydrateState(row);

    const completedActionIds = current.completedActionIds.includes(
      "run_calculator"
    )
      ? current.completedActionIds
      : [...current.completedActionIds, "run_calculator"];

    await this.db.execute(
      `UPDATE employee_profiles
       SET calculator_enc = $1,
           completed_action_ids_json = $2,
           updated_at = $3
       WHERE user_id = $4`,
      [
        encryptJson(inputs),
        JSON.stringify(completedActionIds),
        new Date().toISOString(),
        user.sub,
      ]
    );

    await this.auditService.append({
      actor: user.email,
      action: "CALCULATOR_PROJECTION_SAVED",
      resource: `rds.employee_profiles (encrypted AES-256-GCM)`,
      severity: "Info",
      outcome: "Allowed",
    });

    return this.getWorkspace(user);
  }

  async toggleGuideRead(
    user: AuthenticatedUser,
    guideId: string
  ): Promise<EmployeeWorkspaceResponse> {
    const guide = await this.db.queryOne<{ id: string }>(
      "SELECT id FROM learning_guides WHERE id = $1",
      [guideId]
    );
    if (!guide) {
      throw new AppError(404, "GUIDE_NOT_FOUND", `Guide "${guideId}" not found.`);
    }

    const row = await this.ensureProfileRow(user.sub);
    const current = this.hydrateState(row);
    const exists = current.readGuideIds.includes(guideId);
    const nextRead = exists
      ? current.readGuideIds.filter((id) => id !== guideId)
      : [...current.readGuideIds, guideId];

    const nextActions =
      nextRead.length > 0 &&
      !current.completedActionIds.includes("read_first_guide")
        ? [...current.completedActionIds, "read_first_guide"]
        : current.completedActionIds;

    await this.db.execute(
      `UPDATE employee_profiles
       SET read_guide_ids_json = $1,
           completed_action_ids_json = $2,
           updated_at = $3
       WHERE user_id = $4`,
      [
        JSON.stringify(nextRead),
        JSON.stringify(nextActions),
        new Date().toISOString(),
        user.sub,
      ]
    );

    return this.getWorkspace(user);
  }

  async toggleMilestone(
    user: AuthenticatedUser,
    milestoneId: string
  ): Promise<EmployeeWorkspaceResponse> {
    const validIds = ACTION_MILESTONES.map((m) => m.id);
    if (!validIds.includes(milestoneId)) {
      throw new AppError(
        404,
        "MILESTONE_NOT_FOUND",
        `Milestone "${milestoneId}" not found.`
      );
    }

    const row = await this.ensureProfileRow(user.sub);
    const current = this.hydrateState(row);
    const exists = current.completedActionIds.includes(milestoneId);
    const nextActions = exists
      ? current.completedActionIds.filter((id) => id !== milestoneId)
      : [...current.completedActionIds, milestoneId];

    await this.db.execute(
      `UPDATE employee_profiles
       SET completed_action_ids_json = $1,
           updated_at = $2
       WHERE user_id = $3`,
      [JSON.stringify(nextActions), new Date().toISOString(), user.sub]
    );

    return this.getWorkspace(user);
  }

  async setCoachConsent(
    user: AuthenticatedUser,
    consent: boolean
  ): Promise<EmployeeWorkspaceResponse> {
    await this.ensureProfileRow(user.sub);
    await this.db.execute(
      `UPDATE employee_profiles
       SET coach_consent = $1,
           updated_at = $2
       WHERE user_id = $3`,
      [consent ? 1 : 0, new Date().toISOString(), user.sub]
    );

    const workspace = await this.getWorkspace(user);
    await this.syncLiveCoachingRequest(user, workspace.state);

    await this.auditService.append({
      actor: user.email,
      action: consent
        ? "COACHING_CONSENT_GRANTED"
        : "COACHING_CONSENT_REVOKED",
      resource: `coaching_brief.${user.maskedCode} (masked summary only)`,
      severity: "Info",
      outcome: "Allowed",
    });

    return workspace;
  }

  async resetDemoData(
    user: AuthenticatedUser
  ): Promise<EmployeeWorkspaceResponse> {
    await this.ensureProfileRow(user.sub);
    const now = new Date().toISOString();

    await this.db.execute(
      `UPDATE employee_profiles
       SET assessment_answers_enc = NULL,
           assessment_score = NULL,
           assessment_completed_at = NULL,
           calculator_enc = $1,
           read_guide_ids_json = '[]',
           completed_action_ids_json = '[]',
           coach_consent = 0,
           updated_at = $2
       WHERE user_id = $3`,
      [encryptJson(DEFAULT_CALCULATOR_INPUTS), now, user.sub]
    );

    await this.db.execute(
      "UPDATE coaching_requests SET active = 0, updated_at = $1 WHERE id = $2",
      [now, `req-live-${user.sub}`]
    );

    await this.auditService.append({
      actor: user.email,
      action: "EMPLOYEE_DEMO_PROGRESS_RESET",
      resource: `rds.employee_profiles (${user.maskedCode})`,
      severity: "Info",
      outcome: "Allowed",
    });

    return this.getWorkspace(user);
  }
}
