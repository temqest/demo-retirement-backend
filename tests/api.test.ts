import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import request from "supertest";
import type { Express } from "express";

process.env.NODE_ENV = "test";

import { createApp } from "../src/app";
import { resolvePostgresSslConfig } from "../src/config/env";
import { createDatabaseAdapter, type DatabaseAdapter } from "../src/db/adapter";
import { initializeSchema } from "../src/db/schema";
import { seedDatabase } from "../src/db/seed";
import { AuditService } from "../src/services/audit.service";

describe("Project Retire API — End-to-End & Security Verification", () => {
  let db: DatabaseAdapter;
  let app: Express;
  let employeeToken: string;
  let employeeRefresh: string;
  let hrToken: string;
  let adminToken: string;

  before(async () => {
    db = createDatabaseAdapter({ sqlitePath: ":memory:" });
    await initializeSchema(db);
    await seedDatabase(db);
    app = createApp(db);

    const empRes = await request(app).post("/api/v1/auth/login").send({
      email: "alex.rivera@company.com",
      password: "demo-password-123",
      role: "employee",
    });
    assert.equal(empRes.status, 200);
    employeeToken = empRes.body.accessToken;
    employeeRefresh = empRes.body.refreshToken;

    const hrRes = await request(app).post("/api/v1/auth/login").send({
      email: "claire.santos@company.com",
      password: "demo-password-123",
      role: "hr",
    });
    assert.equal(hrRes.status, 200);
    hrToken = hrRes.body.accessToken;

    const adminRes = await request(app).post("/api/v1/auth/login").send({
      email: "patrick.admin@company.com",
      password: "demo-password-123",
      role: "admin",
    });
    assert.equal(adminRes.status, 200);
    adminToken = adminRes.body.accessToken;
  });

  after(async () => {
    await db.close();
  });

  describe("Public & Edge Security", () => {
    it("returns live DB health (exempt from rate limiting) and landing metadata", async () => {
      const health = await request(app).get("/api/v1/health");
      assert.equal(health.status, 200);
      assert.equal(health.body.status, "ok");
      assert.equal(health.body.database.ok, true);
      assert.equal(typeof health.body.database.latencyMs, "number");
      assert.equal(health.headers["ratelimit-limit"], undefined);

      const rootHealth = await request(app).get("/health");
      assert.equal(rootHealth.status, 200);
      assert.equal(rootHealth.body.status, "ok");

      const landing = await request(app).get("/api/v1/public/landing");
      assert.equal(landing.status, 200);
      assert.ok(landing.headers["ratelimit-limit"]);
      assert.equal(landing.body.pillars.length, 3);
      assert.equal(landing.body.faq.length, 3);
    });

    it("resolves AWS RDS PostgreSQL SSL configuration safely", () => {
      const rdsSsl = resolvePostgresSslConfig(
        "postgresql://user:pass@retire.abc123.ap-southeast-1.rds.amazonaws.com:5432/project_retire",
        { mode: "auto", nodeEnv: "development" }
      );
      assert.notEqual(rdsSsl, false);

      const prodSsl = resolvePostgresSslConfig(
        "postgresql://user:pass@10.0.1.20:5432/project_retire",
        { mode: "auto", nodeEnv: "production" }
      );
      assert.notEqual(prodSsl, false);

      const localNoSsl = resolvePostgresSslConfig(
        "postgresql://user:pass@localhost:5432/project_retire",
        { mode: "auto", nodeEnv: "development" }
      );
      assert.equal(localNoSsl, false);

      const forcedOff = resolvePostgresSslConfig(
        "postgresql://user:pass@retire.abc123.ap-southeast-1.rds.amazonaws.com:5432/project_retire",
        { mode: "false", nodeEnv: "production" }
      );
      assert.equal(forcedOff, false);
    });

    it("records preview signups and blocks SQLi/XSS via WAF guard", async () => {
      const ok = await request(app)
        .post("/api/v1/public/preview-signup")
        .send({ email: "new.staff@company.com" });
      assert.equal(ok.status, 201);
      assert.equal(ok.body.registered, true);

      const sqli = await request(app)
        .post("/api/v1/public/preview-signup")
        .send({ email: "' OR 1=1 --" });
      assert.equal(sqli.status, 400);
      assert.equal(sqli.body.error.code, "WAF_BLOCKED");

      const xss = await request(app)
        .post("/api/v1/public/preview-signup")
        .send({ email: "<script>alert(1)</script>@company.com" });
      assert.equal(xss.status, 400);
      assert.equal(xss.body.error.code, "WAF_BLOCKED");
    });
  });

  describe("Authentication, Refresh Rotation & Zero-Trust RBAC", () => {
    it("rejects wrong passwords and role escalation attempts", async () => {
      const badPwd = await request(app).post("/api/v1/auth/login").send({
        email: "alex.rivera@company.com",
        password: "incorrect-password",
        role: "employee",
      });
      assert.equal(badPwd.status, 401);

      const escalation = await request(app).post("/api/v1/auth/login").send({
        email: "alex.rivera@company.com",
        password: "demo-password-123",
        role: "admin",
      });
      assert.equal(escalation.status, 403);

      const adminAutoProvision = await request(app)
        .post("/api/v1/auth/login")
        .send({
          email: "attacker.new@company.com",
          password: "demo-password-123",
          role: "admin",
        });
      assert.equal(adminAutoProvision.status, 403);
      assert.equal(
        adminAutoProvision.body.error.code,
        "ADMIN_PROVISIONING_FORBIDDEN"
      );
    });

    it("rotates refresh tokens and blocks replaying old tokens", async () => {
      const rotated = await request(app)
        .post("/api/v1/auth/refresh")
        .send({ refreshToken: employeeRefresh });
      assert.equal(rotated.status, 200);
      assert.ok(rotated.body.accessToken);
      assert.notEqual(rotated.body.refreshToken, employeeRefresh);

      const replay = await request(app)
        .post("/api/v1/auth/refresh")
        .send({ refreshToken: employeeRefresh });
      assert.equal(replay.status, 401);

      employeeToken = rotated.body.accessToken;
      employeeRefresh = rotated.body.refreshToken;
    });

    it("enforces strict RBAC across HR and Admin boundaries", async () => {
      const empToHr = await request(app)
        .get("/api/v1/hr/cohorts")
        .set("Authorization", `Bearer ${employeeToken}`);
      assert.equal(empToHr.status, 403);

      const empToAdmin = await request(app)
        .get("/api/v1/admin/overview")
        .set("Authorization", `Bearer ${employeeToken}`);
      assert.equal(empToAdmin.status, 403);

      const hrToAdmin = await request(app)
        .get("/api/v1/admin/security")
        .set("Authorization", `Bearer ${hrToken}`);
      assert.equal(hrToAdmin.status, 403);
    });
  });

  describe("Employee Portal, Encryption & Cross-Portal Consent Sync", () => {
    it("scores assessments server-side and encrypts sensitive inputs at rest", async () => {
      const res = await request(app)
        .post("/api/v1/employee/assessment")
        .set("Authorization", `Bearer ${employeeToken}`)
        .send({
          answers: {
            savings_habit: 15,
            emergency_buffer: 16,
            retirement_balance: 16,
            benefits_clarity: 16,
            healthcare_prep: 16,
          },
        });
      assert.equal(res.status, 200);
      assert.equal(res.body.state.assessmentScore, 79);
      assert.equal(res.body.readinessTier.label, "On Track");
      assert.ok(
        res.body.state.completedActionIds.includes("complete_assessment")
      );

      const calcRes = await request(app)
        .put("/api/v1/employee/calculator")
        .set("Authorization", `Bearer ${employeeToken}`)
        .send({
          currentAge: 35,
          retirementAge: 60,
          currentSavings: 500000,
          monthlyContribution: 10000,
          annualReturnRate: 7,
          targetMonthlyIncome: 50000,
        });
      assert.equal(calcRes.status, 200);
      assert.ok(calcRes.body.projection.projectedNestEgg > 5_000_000);

      const raw = await db.queryOne<{
        assessment_answers_enc: string;
        calculator_enc: string;
      }>(
        "SELECT assessment_answers_enc, calculator_enc FROM employee_profiles WHERE user_id = $1",
        ["usr-emp-demo"]
      );
      assert.ok(raw?.calculator_enc.includes("AES-256-GCM"));
      assert.ok(!raw?.calculator_enc.includes("500000"));
      assert.ok(raw?.assessment_answers_enc.includes("AES-256-GCM"));
    });

    it("syncs masked coaching brief to HR on consent toggle with zero raw PII", async () => {
      const optIn = await request(app)
        .patch("/api/v1/employee/consent")
        .set("Authorization", `Bearer ${employeeToken}`)
        .send({ consent: true });
      assert.equal(optIn.status, 200);
      assert.equal(optIn.body.state.coachConsent, true);

      const hrQueue = await request(app)
        .get("/api/v1/hr/coaching")
        .set("Authorization", `Bearer ${hrToken}`);
      assert.equal(hrQueue.status, 200);
      assert.equal(hrQueue.body.hasLiveEmployeeConsent, true);

      const liveReq = hrQueue.body.requests.find(
        (r: { maskedCode: string }) => r.maskedCode === "EMP-DEMO"
      );
      assert.ok(liveReq);
      assert.equal(liveReq.readinessScore, 79);
      assert.ok(!JSON.stringify(liveReq).includes("alex.rivera@company.com"));
      assert.ok(!JSON.stringify(liveReq).includes("500000"));

      const scheduled = await request(app)
        .patch(`/api/v1/hr/coaching/${liveReq.id}/status`)
        .set("Authorization", `Bearer ${hrToken}`)
        .send({ status: "Scheduled" });
      assert.equal(scheduled.status, 200);
      assert.equal(scheduled.body.request.status, "Scheduled");

      const revoke = await request(app)
        .patch("/api/v1/employee/consent")
        .set("Authorization", `Bearer ${employeeToken}`)
        .send({ consent: false });
      assert.equal(revoke.status, 200);

      const hrQueueAfter = await request(app)
        .get("/api/v1/hr/coaching")
        .set("Authorization", `Bearer ${hrToken}`);
      assert.equal(hrQueueAfter.body.hasLiveEmployeeConsent, false);
    });
  });

  describe("HR Analytics & Wellness Campaigns", () => {
    it("enforces n>=10 suppression, exports anonymized CSV, and manages campaigns", async () => {
      const suppressed = await request(app)
        .get("/api/v1/hr/cohorts?department=Finance&ageBracket=50%2B")
        .set("Authorization", `Bearer ${hrToken}`);
      assert.equal(suppressed.status, 200);
      assert.equal(suppressed.body.suppressed, true);
      assert.equal(suppressed.body.records.length, 0);

      const csv = await request(app)
        .get("/api/v1/hr/cohorts/export")
        .set("Authorization", `Bearer ${hrToken}`);
      assert.equal(csv.status, 200);
      assert.match(csv.headers["content-type"], /text\/csv/);
      assert.ok(csv.text.startsWith("Department,Age Bracket,Headcount"));

      const created = await request(app)
        .post("/api/v1/hr/campaigns")
        .set("Authorization", `Bearer ${hrToken}`)
        .send({
          title: "Mid-Career Catch-Up Clinic",
          targetCohort: "Ages 40–49",
          format: "Virtual clinic",
          status: "Draft",
          summary: "Actionable guidance for mid-career savers.",
        });
      assert.equal(created.status, 201);

      const cycled = await request(app)
        .patch(`/api/v1/hr/campaigns/${created.body.campaign.id}/status`)
        .set("Authorization", `Bearer ${hrToken}`)
        .send({});
      assert.equal(cycled.status, 200);
      assert.equal(cycled.body.campaign.status, "Scheduled");
    });
  });

  describe("System Admin, Key Rotation, Guide Governance & Audit Immutability", () => {
    it("rotates KMS key without breaking decryption of older profiles", async () => {
      const rotated = await request(app)
        .post("/api/v1/admin/keys/kms-rds/rotate")
        .set("Authorization", `Bearer ${adminToken}`);
      assert.equal(rotated.status, 200);
      assert.equal(rotated.body.key.version, 4);

      // Existing v3 encrypted profile still decrypts cleanly
      const empState = await request(app)
        .get("/api/v1/employee/state")
        .set("Authorization", `Bearer ${employeeToken}`);
      assert.equal(empState.status, 200);
      assert.equal(empState.body.state.calculator.currentSavings, 500000);
    });

    it("unpublishes a learning guide and hides it from Employee Learning Hub", async () => {
      const toggleOff = await request(app)
        .patch("/api/v1/admin/guides/common-pitfalls/publish")
        .set("Authorization", `Bearer ${adminToken}`);
      assert.equal(toggleOff.status, 200);
      assert.equal(toggleOff.body.published, false);

      const empState = await request(app)
        .get("/api/v1/employee/state")
        .set("Authorization", `Bearer ${employeeToken}`);
      assert.equal(empState.body.publishedGuides.length, 5);
      assert.ok(
        !empState.body.publishedGuides.some(
          (g: { id: string }) => g.id === "common-pitfalls"
        )
      );

      // Re-publish to leave clean state
      await request(app)
        .patch("/api/v1/admin/guides/common-pitfalls/publish")
        .set("Authorization", `Bearer ${adminToken}`);
    });

    it("creates manual backup snapshots, denies audit deletion, and maintains hash chain", async () => {
      const backup = await request(app)
        .post("/api/v1/admin/backups")
        .set("Authorization", `Bearer ${adminToken}`);
      assert.equal(backup.status, 201);
      assert.match(backup.body.lastBackupAt, /\(Manual\)/);

      const delAttempt = await request(app)
        .delete("/api/v1/admin/audit-logs/aud-101")
        .set("Authorization", `Bearer ${adminToken}`);
      assert.equal(delAttempt.status, 403);
      assert.equal(delAttempt.body.error.code, "AUDIT_IMMUTABLE");

      const logs = await request(app)
        .get("/api/v1/admin/audit-logs?outcome=Blocked")
        .set("Authorization", `Bearer ${adminToken}`);
      assert.equal(logs.status, 200);
      assert.equal(logs.body.integrity.valid, true);
      assert.ok(
        logs.body.events.some(
          (e: { action: string }) => e.action === "DELETE_AUDIT_RECORD_ATTEMPT"
        )
      );
      assert.ok(
        logs.body.events.some(
          (e: { action: string }) =>
            e.action === "WAF_SQLI_XSS_PATTERN_DETECTED"
        )
      );

      const auditService = new AuditService(db);
      await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          auditService.append({
            actor: "concurrency-test@company.com",
            action: `CONCURRENT_AUDIT_${idx}`,
            resource: "audit_logs.tx_test",
            severity: "Info",
            outcome: "Allowed",
          })
        )
      );
      const integrity = await auditService.verifyChainIntegrity();
      assert.equal(integrity.valid, true);
    });
  });
});
