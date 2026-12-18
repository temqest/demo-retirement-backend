import crypto from "crypto";
import type { DatabaseAdapter } from "../db/adapter";
import { AppError } from "../middleware/error.middleware";
import type { AuditService } from "./audit.service";

export const DEPARTMENTS = [
  "Operations",
  "Engineering",
  "Finance",
  "Customer Care",
  "Sales & Marketing",
] as const;

export const AGE_BRACKETS = ["20–29", "30–39", "40–49", "50+"] as const;

export type Department = (typeof DEPARTMENTS)[number];
export type AgeBracket = (typeof AGE_BRACKETS)[number];
export type CoachingStatus = "Pending" | "Scheduled" | "Completed";
export type CampaignStatus = "Draft" | "Scheduled" | "Active";

export interface CohortRecord {
  id: string;
  department: Department;
  ageBracket: AgeBracket;
  headcount: number;
  participants: number;
  avgScore: number;
  tiers: {
    strong: number;
    onTrack: number;
    building: number;
    starting: number;
  };
  gaps: {
    emergencyReserve: number;
    sssClarity: number;
    healthcarePrep: number;
    savingsHabit: number;
  };
}

export interface AggregatedCohortStats {
  headcount: number;
  participants: number;
  participationRate: number;
  avgScore: number;
  tiers: {
    strong: number;
    onTrack: number;
    building: number;
    starting: number;
  };
  gaps: {
    emergencyReserve: number;
    sssClarity: number;
    healthcarePrep: number;
    savingsHabit: number;
  };
}

export interface CoachingRequestDto {
  id: string;
  maskedCode: string;
  department: string;
  ageBracket: string;
  readinessScore: number;
  readinessTier: string;
  primaryTopic: string;
  requestedAt: string;
  status: CoachingStatus;
  talkingPoints: string[];
  isLiveEmployeeSync: boolean;
}

export interface WellnessCampaignDto {
  id: string;
  title: string;
  targetCohort: string;
  format: string;
  status: CampaignStatus;
  enrolled: number;
  summary: string;
}

interface DbCohortRow {
  id: string;
  department: Department;
  age_bracket: AgeBracket;
  headcount: number;
  participants: number;
  avg_score: number;
  tiers_json: string;
  gaps_json: string;
  [key: string]: unknown;
}

interface DbCoachingRow {
  id: string;
  masked_code: string;
  department: string;
  age_bracket: string;
  readiness_score: number;
  readiness_tier: string;
  primary_topic: string;
  requested_at: string;
  status: CoachingStatus;
  talking_points_json: string;
  is_live_employee_sync: number;
  [key: string]: unknown;
}

interface DbCampaignRow {
  id: string;
  title: string;
  target_cohort: string;
  format: string;
  status: CampaignStatus;
  enrolled: number;
  summary: string;
  [key: string]: unknown;
}

const MIN_COHORT_PARTICIPANTS = 10;

export function aggregateCohorts(records: CohortRecord[]): AggregatedCohortStats {
  if (records.length === 0) {
    return {
      headcount: 0,
      participants: 0,
      participationRate: 0,
      avgScore: 0,
      tiers: { strong: 0, onTrack: 0, building: 0, starting: 0 },
      gaps: {
        emergencyReserve: 0,
        sssClarity: 0,
        healthcarePrep: 0,
        savingsHabit: 0,
      },
    };
  }

  let headcount = 0;
  let participants = 0;
  let weightedScore = 0;
  let emergencySum = 0;
  let sssSum = 0;
  let healthSum = 0;
  let savingsSum = 0;
  const tiers = { strong: 0, onTrack: 0, building: 0, starting: 0 };

  for (const r of records) {
    headcount += r.headcount;
    participants += r.participants;
    weightedScore += r.avgScore * r.participants;
    emergencySum += r.gaps.emergencyReserve * r.participants;
    sssSum += r.gaps.sssClarity * r.participants;
    healthSum += r.gaps.healthcarePrep * r.participants;
    savingsSum += r.gaps.savingsHabit * r.participants;
    tiers.strong += r.tiers.strong;
    tiers.onTrack += r.tiers.onTrack;
    tiers.building += r.tiers.building;
    tiers.starting += r.tiers.starting;
  }

  const denom = Math.max(1, participants);
  return {
    headcount,
    participants,
    participationRate:
      headcount > 0 ? Math.round((participants / headcount) * 100) : 0,
    avgScore: Math.round(weightedScore / denom),
    tiers,
    gaps: {
      emergencyReserve: Math.round(emergencySum / denom),
      sssClarity: Math.round(sssSum / denom),
      healthcarePrep: Math.round(healthSum / denom),
      savingsHabit: Math.round(savingsSum / denom),
    },
  };
}

function buildAnonymizedCsv(records: CohortRecord[]): string {
  const header = [
    "Department",
    "Age Bracket",
    "Headcount",
    "Participants",
    "Participation %",
    "Avg Readiness Score",
    "Emergency Reserve Gap %",
    "SSS & Benefits Gap %",
    "Healthcare Prep Gap %",
    "Savings Habit Gap %",
  ];
  const rows = records.map((r) => [
    `"${r.department}"`,
    `"${r.ageBracket}"`,
    r.headcount,
    r.participants,
    Math.round((r.participants / Math.max(1, r.headcount)) * 100),
    r.avgScore,
    r.gaps.emergencyReserve,
    r.gaps.sssClarity,
    r.gaps.healthcarePrep,
    r.gaps.savingsHabit,
  ]);
  return [header.join(","), ...rows.map((row) => row.join(","))].join("\n");
}

function mapCohortRow(row: DbCohortRow): CohortRecord {
  return {
    id: row.id,
    department: row.department,
    ageBracket: row.age_bracket,
    headcount: Number(row.headcount),
    participants: Number(row.participants),
    avgScore: Number(row.avg_score),
    tiers: JSON.parse(row.tiers_json) as CohortRecord["tiers"],
    gaps: JSON.parse(row.gaps_json) as CohortRecord["gaps"],
  };
}

function mapCoachingRow(row: DbCoachingRow): CoachingRequestDto {
  return {
    id: row.id,
    maskedCode: row.masked_code,
    department: row.department,
    ageBracket: row.age_bracket,
    readinessScore: Number(row.readiness_score),
    readinessTier: row.readiness_tier,
    primaryTopic: row.primary_topic,
    requestedAt: row.requested_at,
    status: row.status,
    talkingPoints: JSON.parse(row.talking_points_json) as string[],
    isLiveEmployeeSync: Boolean(row.is_live_employee_sync),
  };
}

function mapCampaignRow(row: DbCampaignRow): WellnessCampaignDto {
  return {
    id: row.id,
    title: row.title,
    targetCohort: row.target_cohort,
    format: row.format,
    status: row.status,
    enrolled: Number(row.enrolled),
    summary: row.summary,
  };
}

export class HrService {
  constructor(
    private readonly db: DatabaseAdapter,
    private readonly auditService: AuditService
  ) {}

  async getCohorts(filters?: { department?: string; ageBracket?: string }) {
    const conditions: string[] = [`participants >= $1`];
    const params: unknown[] = [MIN_COHORT_PARTICIPANTS];

    if (filters?.department && filters.department !== "All") {
      params.push(filters.department);
      conditions.push(`department = $${params.length}`);
    }
    if (filters?.ageBracket && filters.ageBracket !== "All") {
      params.push(filters.ageBracket);
      conditions.push(`age_bracket = $${params.length}`);
    }

    const rows = await this.db.query<DbCohortRow>(
      `SELECT * FROM cohort_aggregates WHERE ${conditions.join(" AND ")} ORDER BY department ASC, age_bracket ASC`,
      params
    );

    const records = rows.map(mapCohortRow);
    const stats = aggregateCohorts(records);

    return {
      records,
      stats,
      suppressed: records.length === 0,
      minCohortSize: MIN_COHORT_PARTICIPANTS,
      departments: [...DEPARTMENTS],
      ageBrackets: [...AGE_BRACKETS],
    };
  }

  async getOverview() {
    const { records } = await this.getCohorts();
    const orgStats = aggregateCohorts(records);

    const ageBreakdown = AGE_BRACKETS.map((bracket) => ({
      bracket,
      stats: aggregateCohorts(records.filter((r) => r.ageBracket === bracket)),
    }));

    const deptBreakdown = DEPARTMENTS.map((department) => ({
      department,
      stats: aggregateCohorts(
        records.filter((r) => r.department === department)
      ),
    })).sort((a, b) => b.stats.avgScore - a.stats.avgScore);

    const coaching = await this.listCoachingRequests();
    const campaigns = await this.listCampaigns();

    return {
      orgStats,
      ageBreakdown,
      deptBreakdown,
      pendingCoachingCount: coaching.requests.filter(
        (r) => r.status === "Pending"
      ).length,
      activeCampaignCount: campaigns.filter((c) => c.status === "Active")
        .length,
      minCohortSize: MIN_COHORT_PARTICIPANTS,
    };
  }

  async exportCohortsCsv(
    filters: { department?: string; ageBracket?: string },
    actorEmail: string
  ) {
    const { records } = await this.getCohorts(filters);
    if (records.length === 0) {
      throw new AppError(
        400,
        "COHORT_SUPPRESSED",
        "Cannot export: matching cohort has fewer than 10 participants and is suppressed for privacy."
      );
    }

    const csv = buildAnonymizedCsv(records);
    await this.auditService.append({
      actor: actorEmail,
      action: "EXPORT_ANONYMIZED_COHORTS",
      resource: `bi_view.cohort_readiness (n >= ${MIN_COHORT_PARTICIPANTS}, rows=${records.length})`,
      severity: "Info",
      outcome: "Allowed",
    });

    return {
      csv,
      filename: "project-retire-anonymized-cohorts.csv",
      rowCount: records.length,
    };
  }

  async listCoachingRequests() {
    const rows = await this.db.query<DbCoachingRow>(
      `SELECT id, masked_code, department, age_bracket, readiness_score, readiness_tier,
              primary_topic, requested_at, status, talking_points_json, is_live_employee_sync
       FROM coaching_requests
       WHERE active = 1
       ORDER BY is_live_employee_sync DESC, updated_at DESC`
    );

    const requests = rows.map(mapCoachingRow);
    return {
      requests,
      hasLiveEmployeeConsent: requests.some((r) => r.isLiveEmployeeSync),
    };
  }

  async updateCoachingStatus(
    id: string,
    status: CoachingStatus,
    actorEmail: string
  ) {
    const existing = await this.db.queryOne<DbCoachingRow>(
      "SELECT * FROM coaching_requests WHERE id = $1 AND active = 1",
      [id]
    );
    if (!existing) {
      throw new AppError(
        404,
        "COACHING_REQUEST_NOT_FOUND",
        `Coaching request "${id}" not found or consent was revoked.`
      );
    }

    await this.db.execute(
      "UPDATE coaching_requests SET status = $1, updated_at = $2 WHERE id = $3",
      [status, new Date().toISOString(), id]
    );

    await this.auditService.append({
      actor: actorEmail,
      action: "COACHING_STATUS_UPDATED",
      resource: `coaching_queue.${existing.masked_code} -> ${status}`,
      severity: "Info",
      outcome: "Allowed",
    });

    const updated = (await this.db.queryOne<DbCoachingRow>(
      "SELECT * FROM coaching_requests WHERE id = $1",
      [id]
    ))!;
    return mapCoachingRow(updated);
  }

  async listCampaigns(): Promise<WellnessCampaignDto[]> {
    const rows = await this.db.query<DbCampaignRow>(
      "SELECT * FROM wellness_campaigns ORDER BY created_at DESC"
    );
    return rows.map(mapCampaignRow);
  }

  async createCampaign(
    input: {
      title: string;
      targetCohort: string;
      format: string;
      status: CampaignStatus;
      summary: string;
    },
    actorEmail: string
  ): Promise<WellnessCampaignDto> {
    const id = `camp-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
    const now = new Date().toISOString();

    await this.db.execute(
      `INSERT INTO wellness_campaigns
        (id, title, target_cohort, format, status, enrolled, summary, created_at)
       VALUES ($1, $2, $3, $4, $5, 0, $6, $7)`,
      [
        id,
        input.title,
        input.targetCohort,
        input.format,
        input.status,
        input.summary,
        now,
      ]
    );

    await this.auditService.append({
      actor: actorEmail,
      action: "WELLNESS_CAMPAIGN_CREATED",
      resource: `campaigns.${id} ("${input.title.slice(0, 32)}")`,
      severity: "Info",
      outcome: "Allowed",
    });

    const row = (await this.db.queryOne<DbCampaignRow>(
      "SELECT * FROM wellness_campaigns WHERE id = $1",
      [id]
    ))!;
    return mapCampaignRow(row);
  }

  async updateCampaignStatus(
    id: string,
    nextStatus: CampaignStatus | undefined,
    actorEmail: string
  ): Promise<WellnessCampaignDto> {
    const existing = await this.db.queryOne<DbCampaignRow>(
      "SELECT * FROM wellness_campaigns WHERE id = $1",
      [id]
    );
    if (!existing) {
      throw new AppError(
        404,
        "CAMPAIGN_NOT_FOUND",
        `Campaign "${id}" not found.`
      );
    }

    const order: CampaignStatus[] = ["Draft", "Scheduled", "Active"];
    const computedStatus =
      nextStatus ?? order[(order.indexOf(existing.status) + 1) % order.length];

    await this.db.execute(
      "UPDATE wellness_campaigns SET status = $1 WHERE id = $2",
      [computedStatus, id]
    );

    await this.auditService.append({
      actor: actorEmail,
      action: "WELLNESS_CAMPAIGN_STATUS_UPDATED",
      resource: `campaigns.${id} (${existing.status} -> ${computedStatus})`,
      severity: "Info",
      outcome: "Allowed",
    });

    const updated = (await this.db.queryOne<DbCampaignRow>(
      "SELECT * FROM wellness_campaigns WHERE id = $1",
      [id]
    ))!;
    return mapCampaignRow(updated);
  }
}
