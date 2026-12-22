import crypto from "crypto";
import type { DatabaseAdapter } from "../db/adapter";
import { sha256Hex } from "../lib/crypto";

export type AuditSeverity = "Info" | "Warning" | "Critical";
export type AuditOutcome = "Allowed" | "Blocked";

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  resource: string;
  severity: AuditSeverity;
  outcome: AuditOutcome;
  entryHash?: string;
}

export interface AppendAuditInput {
  id?: string;
  timestamp?: string;
  actor: string;
  action: string;
  resource: string;
  severity: AuditSeverity;
  outcome: AuditOutcome;
}

export function formatUtcTimestamp(date: Date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const min = String(date.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}

export class AuditService {
  constructor(private readonly db: DatabaseAdapter) {}

  async append(input: AppendAuditInput): Promise<AuditEvent> {
    return this.db.withTransaction(async (tx) => {
      if (tx.engine === "postgresql") {
        await tx.execRaw("LOCK TABLE audit_logs IN SHARE ROW EXCLUSIVE MODE");
      }

      const latest = await tx.queryOne<{
        seq: number;
        entry_hash: string;
      }>("SELECT seq, entry_hash FROM audit_logs ORDER BY seq DESC LIMIT 1");

      const nextSeq = latest ? Number(latest.seq) + 1 : 1;
      const prevHash = latest ? String(latest.entry_hash) : "GENESIS";
      const id =
        input.id ??
        `aud-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;
      const timestamp = input.timestamp ?? formatUtcTimestamp();

      const payload = [
        nextSeq,
        id,
        timestamp,
        input.actor,
        input.action,
        input.resource,
        input.severity,
        input.outcome,
        prevHash,
      ].join("|");
      const entryHash = sha256Hex(payload);

      await tx.execute(
        `INSERT INTO audit_logs
          (id, timestamp, actor, action, resource, severity, outcome, prev_hash, entry_hash, seq)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          timestamp,
          input.actor,
          input.action,
          input.resource,
          input.severity,
          input.outcome,
          prevHash,
          entryHash,
          nextSeq,
        ]
      );

      return {
        id,
        timestamp,
        actor: input.actor,
        action: input.action,
        resource: input.resource,
        severity: input.severity,
        outcome: input.outcome,
        entryHash,
      };
    });
  }

  async list(filters?: {
    outcome?: AuditOutcome | "All";
    severity?: AuditSeverity | "All";
    limit?: number;
  }): Promise<AuditEvent[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters?.outcome && filters.outcome !== "All") {
      params.push(filters.outcome);
      conditions.push(`outcome = $${params.length}`);
    }
    if (filters?.severity && filters.severity !== "All") {
      params.push(filters.severity);
      conditions.push(`severity = $${params.length}`);
    }

    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit = Math.min(500, Math.max(1, filters?.limit ?? 200));
    params.push(limit);

    const rows = await this.db.query<{
      id: string;
      timestamp: string;
      actor: string;
      action: string;
      resource: string;
      severity: AuditSeverity;
      outcome: AuditOutcome;
      entry_hash: string;
    }>(
      `SELECT id, timestamp, actor, action, resource, severity, outcome, entry_hash
       FROM audit_logs
       ${where}
       ORDER BY seq DESC
       LIMIT $${params.length}`,
      params
    );

    return rows.map((row) => ({
      id: row.id,
      timestamp: row.timestamp,
      actor: row.actor,
      action: row.action,
      resource: row.resource,
      severity: row.severity,
      outcome: row.outcome,
      entryHash: row.entry_hash,
    }));
  }

  async countBlocked(): Promise<number> {
    const row = await this.db.queryOne<{ total: number }>(
      "SELECT COUNT(*) AS total FROM audit_logs WHERE outcome = 'Blocked'"
    );
    return Number(row?.total ?? 0);
  }

  async verifyChainIntegrity(): Promise<{ valid: boolean; checked: number }> {
    const rows = await this.db.query<{
      seq: number;
      id: string;
      timestamp: string;
      actor: string;
      action: string;
      resource: string;
      severity: string;
      outcome: string;
      prev_hash: string;
      entry_hash: string;
    }>("SELECT * FROM audit_logs ORDER BY seq ASC");

    let expectedPrev = "GENESIS";
    for (const row of rows) {
      if (row.prev_hash !== expectedPrev) {
        return { valid: false, checked: rows.length };
      }
      const payload = [
        Number(row.seq),
        row.id,
        row.timestamp,
        row.actor,
        row.action,
        row.resource,
        row.severity,
        row.outcome,
        row.prev_hash,
      ].join("|");
      const computed = sha256Hex(payload);
      if (computed !== row.entry_hash) {
        return { valid: false, checked: rows.length };
      }
      expectedPrev = row.entry_hash;
    }

    return { valid: true, checked: rows.length };
  }
}
