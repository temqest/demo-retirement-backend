import type { DatabaseAdapter } from "./adapter";

const CORE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee', 'hr', 'admin')),
  department TEXT NOT NULL DEFAULT 'Engineering',
  age_bracket TEXT NOT NULL DEFAULT '30–39',
  masked_code TEXT NOT NULL UNIQUE,
  mfa_enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS employee_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  assessment_answers_enc TEXT,
  assessment_score INTEGER,
  assessment_completed_at TEXT,
  calculator_enc TEXT NOT NULL,
  read_guide_ids_json TEXT NOT NULL DEFAULT '[]',
  completed_action_ids_json TEXT NOT NULL DEFAULT '[]',
  coach_consent INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learning_guides (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  read_minutes INTEGER NOT NULL,
  summary TEXT NOT NULL,
  takeaways_json TEXT NOT NULL,
  sections_json TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cohort_aggregates (
  id TEXT PRIMARY KEY,
  department TEXT NOT NULL,
  age_bracket TEXT NOT NULL,
  headcount INTEGER NOT NULL,
  participants INTEGER NOT NULL,
  avg_score INTEGER NOT NULL,
  tiers_json TEXT NOT NULL,
  gaps_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coaching_requests (
  id TEXT PRIMARY KEY,
  employee_user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  masked_code TEXT NOT NULL,
  department TEXT NOT NULL,
  age_bracket TEXT NOT NULL,
  readiness_score INTEGER NOT NULL,
  readiness_tier TEXT NOT NULL,
  primary_topic TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Pending', 'Scheduled', 'Completed')),
  talking_points_json TEXT NOT NULL,
  is_live_employee_sync INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wellness_campaigns (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  target_cohort TEXT NOT NULL,
  format TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Draft', 'Scheduled', 'Active')),
  enrolled INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS managed_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  service TEXT NOT NULL,
  version INTEGER NOT NULL,
  schedule TEXT NOT NULL,
  last_rotated TEXT NOT NULL,
  purpose TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backup_snapshots (
  id TEXT PRIMARY KEY,
  triggered_by TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('Automated', 'Manual')),
  storage_target TEXT NOT NULL,
  encryption TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  resource TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('Info', 'Warning', 'Critical')),
  outcome TEXT NOT NULL CHECK (outcome IN ('Allowed', 'Blocked')),
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  seq INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_logs_seq ON audit_logs(seq);

CREATE TABLE IF NOT EXISTS preview_signups (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
`;

const SQLITE_IMMUTABILITY_TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS prevent_audit_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'Audit logs are append-only: UPDATE denied');
END;

CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'Audit logs are append-only: DELETE denied');
END;
`;

const POSTGRES_IMMUTABILITY_TRIGGERS = `
CREATE OR REPLACE FUNCTION reject_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are append-only: % denied', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS prevent_audit_update ON audit_logs;
CREATE TRIGGER prevent_audit_update
BEFORE UPDATE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation();

DROP TRIGGER IF EXISTS prevent_audit_delete ON audit_logs;
CREATE TRIGGER prevent_audit_delete
BEFORE DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation();
`;

export async function initializeSchema(db: DatabaseAdapter): Promise<void> {
  await db.execRaw(CORE_TABLES_SQL);
  if (db.engine === "sqlite") {
    await db.execRaw(SQLITE_IMMUTABILITY_TRIGGERS);
  } else {
    await db.execRaw(POSTGRES_IMMUTABILITY_TRIGGERS);
  }
}
