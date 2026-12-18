# Project Retire — Backend API (Node.js + Express + TypeScript)

Modular monolith backend for **Project Retire** supporting the **Employee Dashboard**, **HR & Wellness Portal**, and **System Admin & IT Ops Console** with Zero-Trust RBAC, AES-256-GCM field encryption, deterministic financial projections, `n >= 10` anonymized cohort analytics, and a hash-chained append-only audit ledger.

## Quick Start (Local Development)

```bash
npm install
cp .env.example .env
npm run dev
```

The API listens on `http://localhost:4000/api/v1` and automatically initializes and seeds a local SQLite database at `./data/project-retire.db` (zero external database installation required).

### Switching to AWS RDS PostgreSQL

Set `DATABASE_URL=postgresql://user:pass@host:5432/project_retire` in `.env` (or AWS App Runner / Secrets Manager environment variables). The `DatabaseAdapter` automatically switches from local `node:sqlite` to `pg.Pool`.

## Seeded Demo Accounts

| Workspace Role | Email | Password |
| :--- | :--- | :--- |
| **Employee** | `alex.rivera@company.com` | `demo-password-123` |
| **HR & Wellness** | `claire.santos@company.com` | `demo-password-123` |
| **System Admin (MFA)** | `patrick.admin@company.com` | `demo-password-123` |

## Scripts

- `npm run dev` — Run with live reload (`tsx watch`)
- `npm run build` — Compile TypeScript to `dist/`
- `npm start` — Run compiled production server
- `npm run seed` — Idempotently initialize & seed database
- `npm test` — Run full integration & security test suite

## API Overview (`/api/v1`)

### Public
- `GET /health` — Service health & DB engine status
- `GET /public/landing` — Program pillars & FAQ content
- `POST /public/preview-signup` — Landing preview interest signup

### Auth & Zero-Trust RBAC
- `POST /auth/login` — Email/password login + role validation (returns JWT + rotating refresh token)
- `POST /auth/refresh` — Single-use refresh token rotation
- `POST /auth/logout` — Revokes refresh token & appends audit event
- `GET /auth/me` — Authenticated identity claims
- `POST /auth/mfa/verify` — Admin 6-digit MFA step-up verification

### Employee Portal (`Bearer JWT`, scoped strictly to `jwt.sub`)
- `GET /employee/state` — Decrypted personal profile, projection, tier, milestones & published guides
- `POST /employee/assessment` — Server-side 5-question scoring + AES-256-GCM encrypted save
- `POST /employee/calculator/project` — Stateless deterministic retirement projection
- `PUT /employee/calculator` — Save encrypted calculator inputs
- `POST /employee/guides/:guideId/toggle` — Toggle learning guide read state
- `POST /employee/milestones/:milestoneId/toggle` — Toggle action milestone completion
- `PATCH /employee/consent` — Toggle 1-on-1 coaching consent (syncs/revokes masked brief in HR)
- `POST /employee/reset` — Reset personal demo progress

### HR & Wellness (`role: hr | admin`)
- `GET /hr/overview` — Organization readiness pulse, age & department breakdowns
- `GET /hr/cohorts` — Filterable anonymized cohorts (`participants >= 10` enforced)
- `GET /hr/cohorts/export` — Anonymized CSV export (audited)
- `GET /hr/coaching` — Consent-gated masked coaching queue (zero raw PII/salary)
- `PATCH /hr/coaching/:id/status` — Update coaching status (`Pending` / `Scheduled` / `Completed`)
- `GET /hr/campaigns`, `POST /hr/campaigns`, `PATCH /hr/campaigns/:id/status` — Wellness program lifecycle

### System Admin & IT Ops (`role: admin` + MFA verified)
- `GET /admin/overview` — Live 3-tier health telemetry, DB ping latency, RPO/RTO & budget
- `POST /admin/backups` — Trigger manual encrypted backup snapshot
- `GET /admin/security` — Managed keys & enforced security guardrails
- `POST /admin/keys/:keyId/rotate` — Rotate managed key version (updates active AES-256-GCM key ring)
- `GET /admin/audit-logs` & `GET /admin/audit-logs/export` — Filterable hash-chained audit ledger
- `DELETE /admin/audit-logs/:id` — Intentionally returns `403 AUDIT_IMMUTABLE` & records blocked attempt
- `GET /admin/content` & `PATCH /admin/guides/:guideId/publish` — Publish/unpublish learning guides + RBAC matrix
