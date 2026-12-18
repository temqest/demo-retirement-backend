import bcrypt from "bcryptjs";
import { encryptJson, setActiveEncryptionKeyVersion } from "../lib/crypto";
import { AuditService } from "../services/audit.service";
import { createDatabaseAdapter, type DatabaseAdapter } from "./adapter";
import { initializeSchema } from "./schema";

export const DEFAULT_CALCULATOR_INPUTS = {
  currentAge: 32,
  retirementAge: 60,
  currentSavings: 250000,
  monthlyContribution: 8000,
  annualReturnRate: 7,
  targetMonthlyIncome: 45000,
};

const SEED_GUIDES = [
  {
    id: "emergency-reserve",
    title: "Building a 6-month emergency reserve without feeling stretched",
    category: "Foundations",
    readMinutes: 4,
    summary:
      "Why a separate liquid cushion protects your long-term retirement savings from unexpected detours.",
    takeaways: [
      "Target 3 to 6 months of essential living expenses, not your full gross salary.",
      "Keep emergency funds in a separate, liquid high-yield account so they stay untouched.",
      "Start with a 1-month milestone first—momentum matters more than perfection.",
    ],
    sections: [
      {
        heading: "Why emergency reserves come first",
        body: "When an unexpected medical bill or family need arrives, employees without a cash cushion often pause retirement contributions or withdraw long-term savings early. A modest liquid buffer acts as a shock absorber so your retirement money can keep compounding undisturbed.",
      },
      {
        heading: "How to size your cushion",
        body: "List only your core monthly essentials: housing, utilities, groceries, transportation, and recurring family support. Multiply that number by 3 for a starter goal, and 6 for a full reserve.",
      },
    ],
  },
  {
    id: "sss-and-mp2",
    title: "Understanding SSS pension estimates and voluntary MP2 savings",
    category: "SSS & Benefits",
    readMinutes: 5,
    summary:
      "A plain-language look at how mandatory contributions form your baseline—and how voluntary savings fill the rest.",
    takeaways: [
      "At least 120 monthly SSS contributions are needed to qualify for a lifetime monthly pension.",
      "SSS is designed as a floor, not a full income replacement—most employees need a personal top-up.",
      "Pag-IBIG MP2 offers tax-free, government-backed compounding over 5-year horizons.",
    ],
    sections: [
      {
        heading: "Checking your SSS baseline",
        body: "Log into your My.SSS account once a year to confirm your posted contributions and credited years of service. Knowing your approximate floor removes guesswork and makes planning the gap straightforward.",
      },
      {
        heading: "Layering voluntary savings",
        body: "Pairing your mandatory benefits with a low-friction voluntary vehicle like Pag-IBIG MP2 or a broad equity/balanced fund lets you build a second income stream that stays completely under your control.",
      },
    ],
  },
  {
    id: "healthcare-before-60",
    title: "Planning for healthcare after employer HMO coverage ends",
    category: "Healthcare",
    readMinutes: 4,
    summary:
      "How to anticipate medical inflation and build a calm healthcare buffer before your final decade at work.",
    takeaways: [
      "Company HMO coverage typically ends on your retirement date.",
      "Medical costs tend to rise faster than general consumer inflation.",
      "A dedicated health reserve plus PhilHealth and optional senior coverage creates peace of mind.",
    ],
    sections: [
      {
        heading: "The transition gap at retirement",
        body: "Many working professionals rely entirely on their employer HMO throughout their career and are surprised by individual plan premiums after age 60. Preparing in your 40s or early 50s keeps options affordable.",
      },
      {
        heading: "Practical ways to prepare",
        body: "Earmark a portion of your long-term savings specifically for healthcare, keep annual preventive checkups consistent, and review portable coverage options well before your target retirement year.",
      },
    ],
  },
  {
    id: "decade-playbook",
    title: "Starting in your 20s vs. catching up in your 40s and 50s",
    category: "Foundations",
    readMinutes: 5,
    summary:
      "What actually matters most in each career decade—without guilt or one-size-fits-all rules.",
    takeaways: [
      "In your 20s–30s, time is your strongest lever—consistency beats large amounts.",
      "In your 40s, directing half of every salary raise into savings accelerates progress painlessly.",
      "In your 50s, clarity on expenses, debt payoff, and drawdown sequence takes center stage.",
    ],
    sections: [
      {
        heading: "Different decades, different priorities",
        body: "Early in your career, automating small monthly contributions builds both the habit and decades of compounding. Mid-career employees often juggle family expenses—using salary increases to step up savings avoids lifestyle squeeze.",
      },
      {
        heading: "Preparing for the final stretch",
        body: "Within 10 years of retirement, shift focus toward eliminating high-interest debt, stress-testing your monthly budget, and gradually balancing growth with capital preservation.",
      },
    ],
  },
  {
    id: "inflation-purchasing-power",
    title: "Why inflation matters over a 20-year retirement horizon",
    category: "Investing Basics",
    readMinutes: 4,
    summary:
      "How gentle compounding keeps your future lifestyle comfortable even as everyday prices rise.",
    takeaways: [
      "Cash sitting in low-interest accounts gradually loses purchasing power over decades.",
      "Modest, diversified long-term returns (5%–8%) help outpace inflation steadily.",
      "You don’t need risky speculation—time and diversification do the heavy lifting.",
    ],
    sections: [
      {
        heading: "The quiet effect of rising prices",
        body: "At 3%–4% annual inflation, everyday expenses roughly double every 18 to 24 years. That doesn’t mean you need to chase risky returns—it simply means long-term money deserves to work harder than a standard checking account.",
      },
      {
        heading: "Keeping growth calm and diversified",
        body: "Match your asset mix to your timeline: keep near-term cash safe and liquid, while letting money you won’t touch for 10+ years grow in diversified, low-fee vehicles.",
      },
    ],
  },
  {
    id: "common-pitfalls",
    title: "Five quiet mistakes that delay retirement readiness",
    category: "Investing Basics",
    readMinutes: 3,
    summary:
      "Simple, avoidable habits—from waiting for the 'perfect' time to start, to mixing insurance with savings.",
    takeaways: [
      "Waiting until you earn more costs more in lost compounding than starting small today.",
      "Separate pure protection (term insurance) from long-term savings so fees stay transparent.",
      "Reviewing your plan once a year beats checking market headlines every day.",
    ],
    sections: [
      {
        heading: "Progress over perfection",
        body: "The most common barrier isn’t lack of math skill—it’s waiting until everything feels settled before starting. A calm, repeatable 5-minute check each year outperforms complex spreadsheets abandoned after a week.",
      },
    ],
  },
];

const SEED_COHORTS = [
  {
    id: "ops-20",
    department: "Operations",
    ageBracket: "20–29",
    headcount: 34,
    participants: 24,
    avgScore: 52,
    tiers: { strong: 2, onTrack: 7, building: 9, starting: 6 },
    gaps: { emergencyReserve: 62, sssClarity: 58, healthcarePrep: 48, savingsHabit: 54 },
  },
  {
    id: "ops-30",
    department: "Operations",
    ageBracket: "30–39",
    headcount: 42,
    participants: 33,
    avgScore: 61,
    tiers: { strong: 5, onTrack: 13, building: 11, starting: 4 },
    gaps: { emergencyReserve: 46, sssClarity: 44, healthcarePrep: 56, savingsHabit: 40 },
  },
  {
    id: "ops-40",
    department: "Operations",
    ageBracket: "40–49",
    headcount: 28,
    participants: 23,
    avgScore: 66,
    tiers: { strong: 5, onTrack: 10, building: 6, starting: 2 },
    gaps: { emergencyReserve: 34, sssClarity: 32, healthcarePrep: 64, savingsHabit: 30 },
  },
  {
    id: "ops-50",
    department: "Operations",
    ageBracket: "50+",
    headcount: 16,
    participants: 14,
    avgScore: 73,
    tiers: { strong: 5, onTrack: 6, building: 2, starting: 1 },
    gaps: { emergencyReserve: 22, sssClarity: 20, healthcarePrep: 58, savingsHabit: 24 },
  },
  {
    id: "eng-20",
    department: "Engineering",
    ageBracket: "20–29",
    headcount: 32,
    participants: 26,
    avgScore: 58,
    tiers: { strong: 4, onTrack: 9, building: 9, starting: 4 },
    gaps: { emergencyReserve: 44, sssClarity: 60, healthcarePrep: 50, savingsHabit: 38 },
  },
  {
    id: "eng-30",
    department: "Engineering",
    ageBracket: "30–39",
    headcount: 36,
    participants: 30,
    avgScore: 69,
    tiers: { strong: 8, onTrack: 14, building: 6, starting: 2 },
    gaps: { emergencyReserve: 30, sssClarity: 42, healthcarePrep: 52, savingsHabit: 26 },
  },
  {
    id: "eng-40",
    department: "Engineering",
    ageBracket: "40–49",
    headcount: 18,
    participants: 15,
    avgScore: 74,
    tiers: { strong: 6, onTrack: 6, building: 2, starting: 1 },
    gaps: { emergencyReserve: 20, sssClarity: 28, healthcarePrep: 56, savingsHabit: 22 },
  },
  {
    id: "fin-20",
    department: "Finance",
    ageBracket: "20–29",
    headcount: 16,
    participants: 14,
    avgScore: 65,
    tiers: { strong: 3, onTrack: 6, building: 4, starting: 1 },
    gaps: { emergencyReserve: 32, sssClarity: 36, healthcarePrep: 42, savingsHabit: 28 },
  },
  {
    id: "fin-30",
    department: "Finance",
    ageBracket: "30–39",
    headcount: 24,
    participants: 21,
    avgScore: 74,
    tiers: { strong: 7, onTrack: 10, building: 3, starting: 1 },
    gaps: { emergencyReserve: 22, sssClarity: 24, healthcarePrep: 46, savingsHabit: 18 },
  },
  {
    id: "fin-40",
    department: "Finance",
    ageBracket: "40–49",
    headcount: 18,
    participants: 16,
    avgScore: 78,
    tiers: { strong: 7, onTrack: 6, building: 2, starting: 1 },
    gaps: { emergencyReserve: 16, sssClarity: 18, healthcarePrep: 48, savingsHabit: 15 },
  },
  {
    id: "care-20",
    department: "Customer Care",
    ageBracket: "20–29",
    headcount: 38,
    participants: 27,
    avgScore: 49,
    tiers: { strong: 1, onTrack: 6, building: 12, starting: 8 },
    gaps: { emergencyReserve: 68, sssClarity: 64, healthcarePrep: 54, savingsHabit: 62 },
  },
  {
    id: "care-30",
    department: "Customer Care",
    ageBracket: "30–39",
    headcount: 30,
    participants: 23,
    avgScore: 58,
    tiers: { strong: 3, onTrack: 8, building: 8, starting: 4 },
    gaps: { emergencyReserve: 52, sssClarity: 50, healthcarePrep: 60, savingsHabit: 46 },
  },
  {
    id: "care-40",
    department: "Customer Care",
    ageBracket: "40–49",
    headcount: 14,
    participants: 11,
    avgScore: 63,
    tiers: { strong: 2, onTrack: 5, building: 3, starting: 1 },
    gaps: { emergencyReserve: 38, sssClarity: 36, healthcarePrep: 66, savingsHabit: 34 },
  },
  {
    id: "sales-20",
    department: "Sales & Marketing",
    ageBracket: "20–29",
    headcount: 22,
    participants: 16,
    avgScore: 55,
    tiers: { strong: 2, onTrack: 5, building: 6, starting: 3 },
    gaps: { emergencyReserve: 56, sssClarity: 58, healthcarePrep: 46, savingsHabit: 48 },
  },
  {
    id: "sales-30",
    department: "Sales & Marketing",
    ageBracket: "30–39",
    headcount: 24,
    participants: 19,
    avgScore: 64,
    tiers: { strong: 4, onTrack: 8, building: 5, starting: 2 },
    gaps: { emergencyReserve: 40, sssClarity: 42, healthcarePrep: 54, savingsHabit: 36 },
  },
  {
    id: "sales-50",
    department: "Sales & Marketing",
    ageBracket: "50+",
    headcount: 12,
    participants: 10,
    avgScore: 71,
    tiers: { strong: 3, onTrack: 4, building: 2, starting: 1 },
    gaps: { emergencyReserve: 26, sssClarity: 24, healthcarePrep: 62, savingsHabit: 24 },
  },
];

const SEED_COACHING_REQUESTS = [
  {
    id: "req-1",
    maskedCode: "EMP-4821",
    department: "Operations",
    ageBracket: "40–49",
    readinessScore: 62,
    readinessTier: "On Track",
    primaryTopic: "Healthcare planning before age 60",
    requestedAt: "2 days ago",
    status: "Pending",
    talkingPoints: [
      "Review transition options when employer HMO ends at retirement.",
      "Discuss allocating a separate long-term health reserve alongside MP2.",
      "No raw salary or account numbers are visible in this brief.",
    ],
  },
  {
    id: "req-2",
    maskedCode: "EMP-3109",
    department: "Customer Care",
    ageBracket: "20–29",
    readinessScore: 44,
    readinessTier: "Building Momentum",
    primaryTopic: "Starter emergency fund & payday automation",
    requestedAt: "3 days ago",
    status: "Pending",
    talkingPoints: [
      "Focus on reaching a 1-month essential cushion before investment risk.",
      "Walk through automated 5% payday transfers.",
      "Share the Foundations emergency reserve reading guide.",
    ],
  },
  {
    id: "req-3",
    maskedCode: "EMP-5914",
    department: "Engineering",
    ageBracket: "30–39",
    readinessScore: 71,
    readinessTier: "On Track",
    primaryTopic: "Voluntary MP2 vs. diversified long-term funds",
    requestedAt: "5 days ago",
    status: "Scheduled",
    talkingPoints: [
      "Compare 5-year MP2 horizons with long-term balanced growth options.",
      "Stress-test target retirement age under a 5% conservative return.",
    ],
  },
  {
    id: "req-4",
    maskedCode: "EMP-1208",
    department: "Sales & Marketing",
    ageBracket: "50+",
    readinessScore: 76,
    readinessTier: "On Track",
    primaryTopic: "Final-decade drawdown & SSS timeline check",
    requestedAt: "1 week ago",
    status: "Completed",
    talkingPoints: [
      "Verify My.SSS posted contributions and 120-month pension eligibility.",
      "Review gradual shift toward capital preservation in the final 5 years.",
    ],
  },
];

const SEED_CAMPAIGNS = [
  {
    id: "camp-1",
    title: "Mid-Career Healthcare Planning Workshop",
    targetCohort: "Ages 40–49 · All Departments",
    format: "45-min virtual session",
    status: "Active",
    enrolled: 68,
    summary:
      "Addresses the #1 readiness gap for employees in their 40s: preparing for medical costs after employer HMO coverage ends.",
  },
  {
    id: "camp-2",
    title: "SSS & Voluntary MP2 Benefits Refresher",
    targetCohort: "Ages 20–39 · Operations & Customer Care",
    format: "Interactive Q&A + guide pack",
    status: "Active",
    enrolled: 94,
    summary:
      "Plain-language walkthrough of checking My.SSS contributions and layering small voluntary savings early.",
  },
  {
    id: "camp-3",
    title: "Pre-Retirement 50+ Transition Series",
    targetCohort: "Ages 50+ · All Departments",
    format: "3-part small-group clinic",
    status: "Scheduled",
    enrolled: 31,
    summary:
      "Focused guidance on debt-free transition, drawdown pacing, and scheduling optional 1-on-1 coaching sessions.",
  },
  {
    id: "camp-4",
    title: "New Hire Financial Foundations Nudge",
    targetCohort: "Tenure < 1 year · All Departments",
    format: "Automated onboarding email",
    status: "Draft",
    enrolled: 0,
    summary:
      "Invites new employees to complete the 5-minute readiness check during their first 90 days.",
  },
];

const SEED_KEYS = [
  {
    id: "kms-rds",
    name: "Primary Data-at-Rest CMK",
    service: "AWS KMS",
    version: 3,
    schedule: "Automatic every 365 days",
    lastRotated: "Nov 14, 2026",
    purpose:
      "Encrypts RDS PostgreSQL storage, snapshots, and DynamoDB audit tables.",
  },
  {
    id: "sm-db",
    name: "PostgreSQL Application Credentials",
    service: "AWS Secrets Manager",
    version: 12,
    schedule: "Automatic every 30 days",
    lastRotated: "Dec 01, 2026",
    purpose:
      "Zero-downtime credential rotation between App Runner and private RDS.",
  },
  {
    id: "cognito-jwt",
    name: "Access & Refresh Token Signing Key",
    service: "Amazon Cognito",
    version: 5,
    schedule: "Short-lived 30m JWTs + Refresh rotation",
    lastRotated: "Dec 10, 2026",
    purpose:
      "Signs stateless employee, HR, and MFA-verified admin session tokens.",
  },
];

const SEED_AUDIT_EVENTS = [
  {
    id: "aud-101",
    timestamp: "2026-12-16 18:12 UTC",
    actor: "app-runner-service-role",
    action: "DELETE_AUDIT_RECORD_TEST",
    resource: "dynamodb.audit_logs (IAM Deny)",
    severity: "Warning" as const,
    outcome: "Blocked" as const,
  },
  {
    id: "aud-102",
    timestamp: "2026-12-16 21:30 UTC",
    actor: "patrick.admin@company.com",
    action: "MFA_SESSION_VERIFIED",
    resource: "cognito.admin_pool",
    severity: "Info" as const,
    outcome: "Allowed" as const,
  },
  {
    id: "aud-103",
    timestamp: "2026-12-17 09:00 UTC",
    actor: "aws-rds-backup-service",
    action: "AUTOMATED_SNAPSHOT_COMPLETE",
    resource: "rds-prod-retire (AES-256 KMS)",
    severity: "Info" as const,
    outcome: "Allowed" as const,
  },
  {
    id: "aud-104",
    timestamp: "2026-12-17 11:05 UTC",
    actor: "hr.wellness@company.com",
    action: "READ_RAW_EMPLOYEE_SALARY",
    resource: "rds.employee_profiles (RBAC Guard)",
    severity: "Warning" as const,
    outcome: "Blocked" as const,
  },
  {
    id: "aud-105",
    timestamp: "2026-12-17 13:18 UTC",
    actor: "external_probe (203.0.113.42)",
    action: "WAF_SQLI_PATTERN_DETECTED",
    resource: "/api/v1/assessments",
    severity: "Critical" as const,
    outcome: "Blocked" as const,
  },
  {
    id: "aud-106",
    timestamp: "2026-12-17 14:42 UTC",
    actor: "hr.wellness@company.com",
    action: "EXPORT_ANONYMIZED_COHORTS",
    resource: "bi_view.cohort_readiness (n >= 10)",
    severity: "Info" as const,
    outcome: "Allowed" as const,
  },
];

export async function seedDatabase(db: DatabaseAdapter): Promise<void> {
  const now = new Date().toISOString();

  // 1. Managed keys first so active KMS key version is synced before encrypting profiles
  for (const key of SEED_KEYS) {
    const existing = await db.queryOne<{ version: number }>(
      "SELECT version FROM managed_keys WHERE id = $1",
      [key.id]
    );
    if (!existing) {
      await db.execute(
        `INSERT INTO managed_keys (id, name, service, version, schedule, last_rotated, purpose)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          key.id,
          key.name,
          key.service,
          key.version,
          key.schedule,
          key.lastRotated,
          key.purpose,
        ]
      );
    }
  }

  const kmsRow = await db.queryOne<{ version: number }>(
    "SELECT version FROM managed_keys WHERE id = $1",
    ["kms-rds"]
  );
  if (kmsRow) {
    setActiveEncryptionKeyVersion(Number(kmsRow.version));
  }

  // 2. Demo users (all use demo-password-123 hashed with bcrypt)
  const demoPasswordHash = await bcrypt.hash("demo-password-123", 10);
  const demoUsers = [
    {
      id: "usr-emp-demo",
      email: "alex.rivera@company.com",
      displayName: "Alex Rivera",
      role: "employee",
      department: "Engineering",
      ageBracket: "30–39",
      maskedCode: "EMP-DEMO",
      mfaEnabled: 0,
    },
    {
      id: "usr-hr-demo",
      email: "claire.santos@company.com",
      displayName: "Claire Santos",
      role: "hr",
      department: "HR & Wellness",
      ageBracket: "30–39",
      maskedCode: "HR-1001",
      mfaEnabled: 0,
    },
    {
      id: "usr-admin-demo",
      email: "patrick.admin@company.com",
      displayName: "Patrick Admin",
      role: "admin",
      department: "IT Ops",
      ageBracket: "20–29",
      maskedCode: "ADM-0001",
      mfaEnabled: 1,
    },
  ];

  for (const u of demoUsers) {
    const existing = await db.queryOne<{ id: string }>(
      "SELECT id FROM users WHERE email = $1",
      [u.email]
    );
    if (!existing) {
      await db.execute(
        `INSERT INTO users (id, email, password_hash, display_name, role, department, age_bracket, masked_code, mfa_enabled, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          u.id,
          u.email,
          demoPasswordHash,
          u.displayName,
          u.role,
          u.department,
          u.ageBracket,
          u.maskedCode,
          u.mfaEnabled,
          now,
        ]
      );
    }

    const existingProfile = await db.queryOne<{ user_id: string }>(
      "SELECT user_id FROM employee_profiles WHERE user_id = $1",
      [existing?.id ?? u.id]
    );
    if (!existingProfile) {
      await db.execute(
        `INSERT INTO employee_profiles
          (user_id, assessment_answers_enc, assessment_score, assessment_completed_at, calculator_enc, read_guide_ids_json, completed_action_ids_json, coach_consent, updated_at)
         VALUES ($1, NULL, NULL, NULL, $2, '[]', '[]', 0, $3)`,
        [existing?.id ?? u.id, encryptJson(DEFAULT_CALCULATOR_INPUTS), now]
      );
    }
  }

  // 3. Learning guides
  for (let idx = 0; idx < SEED_GUIDES.length; idx++) {
    const g = SEED_GUIDES[idx];
    const existing = await db.queryOne<{ id: string }>(
      "SELECT id FROM learning_guides WHERE id = $1",
      [g.id]
    );
    if (!existing) {
      await db.execute(
        `INSERT INTO learning_guides
          (id, title, category, read_minutes, summary, takeaways_json, sections_json, published, sort_order, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $9)`,
        [
          g.id,
          g.title,
          g.category,
          g.readMinutes,
          g.summary,
          JSON.stringify(g.takeaways),
          JSON.stringify(g.sections),
          idx + 1,
          now,
        ]
      );
    }
  }

  // 4. Anonymized cohorts
  for (const c of SEED_COHORTS) {
    const existing = await db.queryOne<{ id: string }>(
      "SELECT id FROM cohort_aggregates WHERE id = $1",
      [c.id]
    );
    if (!existing) {
      await db.execute(
        `INSERT INTO cohort_aggregates
          (id, department, age_bracket, headcount, participants, avg_score, tiers_json, gaps_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          c.id,
          c.department,
          c.ageBracket,
          c.headcount,
          c.participants,
          c.avgScore,
          JSON.stringify(c.tiers),
          JSON.stringify(c.gaps),
        ]
      );
    }
  }

  // 5. Coaching requests
  for (const req of SEED_COACHING_REQUESTS) {
    const existing = await db.queryOne<{ id: string }>(
      "SELECT id FROM coaching_requests WHERE id = $1",
      [req.id]
    );
    if (!existing) {
      await db.execute(
        `INSERT INTO coaching_requests
          (id, employee_user_id, masked_code, department, age_bracket, readiness_score, readiness_tier, primary_topic, requested_at, status, talking_points_json, is_live_employee_sync, active, updated_at)
         VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, 1, $11)`,
        [
          req.id,
          req.maskedCode,
          req.department,
          req.ageBracket,
          req.readinessScore,
          req.readinessTier,
          req.primaryTopic,
          req.requestedAt,
          req.status,
          JSON.stringify(req.talkingPoints),
          now,
        ]
      );
    }
  }

  // 6. Wellness campaigns
  for (const camp of SEED_CAMPAIGNS) {
    const existing = await db.queryOne<{ id: string }>(
      "SELECT id FROM wellness_campaigns WHERE id = $1",
      [camp.id]
    );
    if (!existing) {
      await db.execute(
        `INSERT INTO wellness_campaigns
          (id, title, target_cohort, format, status, enrolled, summary, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          camp.id,
          camp.title,
          camp.targetCohort,
          camp.format,
          camp.status,
          camp.enrolled,
          camp.summary,
          now,
        ]
      );
    }
  }

  // 7. Initial automated backup record
  const existingBackup = await db.queryOne<{ id: string }>(
    "SELECT id FROM backup_snapshots LIMIT 1"
  );
  if (!existingBackup) {
    await db.execute(
      `INSERT INTO backup_snapshots
        (id, triggered_by, mode, storage_target, encryption, label, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        "snap-init-001",
        "aws-rds-backup-service",
        "Automated",
        "rds-prod-retire (AES-256 KMS)",
        "AES-256 / KMS",
        "Today, 09:00 UTC (Automated)",
        now,
      ]
    );
  }

  // 8. Seed initial immutable audit trail (only if empty)
  const existingAudit = await db.queryOne<{ id: string }>(
    "SELECT id FROM audit_logs LIMIT 1"
  );
  if (!existingAudit) {
    const auditService = new AuditService(db);
    for (const ev of SEED_AUDIT_EVENTS) {
      await auditService.append(ev);
    }
  }
}

if (require.main === module) {
  (async () => {
    const db = createDatabaseAdapter();
    try {
      await initializeSchema(db);
      await seedDatabase(db);
      console.log(
        `[Seed] Database initialized and seeded cleanly (${db.engine}: ${db.location})`
      );
    } finally {
      await db.close();
    }
  })().catch((err) => {
    console.error("[Seed] Failed:", err);
    process.exit(1);
  });
}
