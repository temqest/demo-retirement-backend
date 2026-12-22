import fs from "fs";
import path from "path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { Pool, type PoolClient } from "pg";
import { env, resolvePostgresSslConfig } from "../config/env";

export type DbEngine = "sqlite" | "postgresql";

export interface DatabaseAdapter {
  readonly engine: DbEngine;
  readonly location: string;
  readonly sslEnabled: boolean;
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<T[]>;
  queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<T | null>;
  execute(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  execRaw(sql: string): Promise<void>;
  withTransaction<T>(fn: (tx: DatabaseAdapter) => Promise<T>): Promise<T>;
  ping(): Promise<{ ok: boolean; latencyMs: number }>;
  createLocalBackup?(snapshotId: string): Promise<string | null>;
  close(): Promise<void>;
}

/**
 * Converts PostgreSQL-style numbered placeholders ($1, $2, ...) into
 * positional `?` placeholders and re-orders the parameter array for SQLite.
 */
function normalizeSqliteQuery(
  sql: string,
  params: unknown[] = []
): { sql: string; values: SQLInputValue[] } {
  const values: SQLInputValue[] = [];
  const normalizedSql = sql.replace(/\$(\d+)/g, (_match, idxStr: string) => {
    const idx = Number(idxStr) - 1;
    const raw = params[idx];
    if (raw === undefined || raw === null) {
      values.push(null);
    } else if (typeof raw === "boolean") {
      values.push(raw ? 1 : 0);
    } else if (
      typeof raw === "string" ||
      typeof raw === "number" ||
      typeof raw === "bigint" ||
      raw instanceof Uint8Array
    ) {
      values.push(raw);
    } else {
      values.push(JSON.stringify(raw));
    }
    return "?";
  });

  if (values.length === 0 && params.length > 0 && sql.includes("?")) {
    for (const raw of params) {
      if (raw === undefined || raw === null) {
        values.push(null);
      } else if (typeof raw === "boolean") {
        values.push(raw ? 1 : 0);
      } else if (
        typeof raw === "string" ||
        typeof raw === "number" ||
        typeof raw === "bigint" ||
        raw instanceof Uint8Array
      ) {
        values.push(raw);
      } else {
        values.push(JSON.stringify(raw));
      }
    }
  }

  return { sql: normalizedSql, values };
}

class SqliteAdapter implements DatabaseAdapter {
  public readonly engine: DbEngine = "sqlite";
  public readonly location: string;
  public readonly sslEnabled = false;
  private readonly db: DatabaseSync;
  private txChain: Promise<void> = Promise.resolve();

  constructor(sqlitePath: string) {
    this.location = sqlitePath;
    if (sqlitePath !== ":memory:") {
      const dir = path.dirname(sqlitePath);
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(sqlitePath);
    this.db.exec("PRAGMA foreign_keys = ON;");
    if (sqlitePath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<T[]> {
    const { sql: q, values } = normalizeSqliteQuery(sql, params);
    const stmt = this.db.prepare(q);
    const rows = stmt.all(...values) as Record<string, unknown>[];
    return rows.map((row) => ({ ...row }) as T);
  }

  async queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<T | null> {
    const { sql: q, values } = normalizeSqliteQuery(sql, params);
    const stmt = this.db.prepare(q);
    const row = stmt.get(...values) as Record<string, unknown> | undefined;
    return row ? ({ ...row } as T) : null;
  }

  async execute(
    sql: string,
    params: unknown[] = []
  ): Promise<{ changes: number }> {
    const { sql: q, values } = normalizeSqliteQuery(sql, params);
    const stmt = this.db.prepare(q);
    const res = stmt.run(...values);
    return { changes: Number(res.changes ?? 0) };
  }

  async execRaw(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async withTransaction<T>(
    fn: (tx: DatabaseAdapter) => Promise<T>
  ): Promise<T> {
    let release!: () => void;
    const prev = this.txChain;
    this.txChain = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;
    try {
      this.db.exec("BEGIN IMMEDIATE;");
      try {
        const result = await fn(this);
        this.db.exec("COMMIT;");
        return result;
      } catch (err) {
        try {
          this.db.exec("ROLLBACK;");
        } catch {
          // Ignore rollback error if transaction was already aborted
        }
        throw err;
      }
    } finally {
      release();
    }
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number }> {
    const start = performance.now();
    this.db.prepare("SELECT 1 AS ok").get();
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    return { ok: true, latencyMs };
  }

  async createLocalBackup(snapshotId: string): Promise<string | null> {
    if (this.location === ":memory:" || !fs.existsSync(this.location)) {
      return null;
    }
    const backupDir = path.join(path.dirname(this.location), "snapshots");
    fs.mkdirSync(backupDir, { recursive: true });
    const targetFile = path.join(backupDir, `${snapshotId}.db`);
    fs.copyFileSync(this.location, targetFile);
    return targetFile;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

class PostgresTxAdapter implements DatabaseAdapter {
  public readonly engine: DbEngine = "postgresql";
  public readonly location = "rds-postgresql";
  public readonly sslEnabled: boolean;

  constructor(
    private readonly client: PoolClient,
    sslEnabled: boolean
  ) {
    this.sslEnabled = sslEnabled;
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<T[]> {
    const res = await this.client.query(sql, params);
    return res.rows as T[];
  }

  async queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<T | null> {
    const res = await this.client.query(sql, params);
    return (res.rows[0] as T | undefined) ?? null;
  }

  async execute(
    sql: string,
    params: unknown[] = []
  ): Promise<{ changes: number }> {
    const res = await this.client.query(sql, params);
    return { changes: res.rowCount ?? 0 };
  }

  async execRaw(sql: string): Promise<void> {
    await this.client.query(sql);
  }

  async withTransaction<T>(
    fn: (tx: DatabaseAdapter) => Promise<T>
  ): Promise<T> {
    return fn(this);
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number }> {
    const start = performance.now();
    await this.client.query("SELECT 1");
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    return { ok: true, latencyMs };
  }

  async close(): Promise<void> {
    // Lifecycle owned by parent transaction
  }
}

class PostgresAdapter implements DatabaseAdapter {
  public readonly engine: DbEngine = "postgresql";
  public readonly location: string;
  public readonly sslEnabled: boolean;
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.location = "rds-postgresql";
    const ssl = resolvePostgresSslConfig(connectionString, {
      mode: env.DATABASE_SSL,
      nodeEnv: env.NODE_ENV,
      rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED,
      caPath: env.DATABASE_SSL_CA_PATH,
    });
    this.sslEnabled = ssl !== false;

    if (
      ssl !== false &&
      ssl.rejectUnauthorized === false &&
      env.NODE_ENV === "production"
    ) {
      console.warn(
        "[Database] PostgreSQL SSL is enabled without a custom CA bundle (rejectUnauthorized=false). Set DATABASE_SSL_CA_PATH to the AWS RDS CA bundle PEM for strict certificate verification."
      );
    }

    this.pool = new Pool({
      connectionString,
      ssl,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<T[]> {
    const res = await this.pool.query(sql, params);
    return res.rows as T[];
  }

  async queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<T | null> {
    const res = await this.pool.query(sql, params);
    return (res.rows[0] as T | undefined) ?? null;
  }

  async execute(
    sql: string,
    params: unknown[] = []
  ): Promise<{ changes: number }> {
    const res = await this.pool.query(sql, params);
    return { changes: res.rowCount ?? 0 };
  }

  async execRaw(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async withTransaction<T>(
    fn: (tx: DatabaseAdapter) => Promise<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const txAdapter = new PostgresTxAdapter(client, this.sslEnabled);
      try {
        const result = await fn(txAdapter);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    } finally {
      client.release();
    }
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number }> {
    const start = performance.now();
    await this.pool.query("SELECT 1");
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    return { ok: true, latencyMs };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function createDatabaseAdapter(options?: {
  sqlitePath?: string;
  databaseUrl?: string;
}): DatabaseAdapter {
  const pgUrl = options?.databaseUrl ?? env.DATABASE_URL;
  if (
    pgUrl &&
    (pgUrl.startsWith("postgres://") || pgUrl.startsWith("postgresql://"))
  ) {
    return new PostgresAdapter(pgUrl);
  }
  const sqlitePath = options?.sqlitePath ?? env.resolvedSqlitePath;
  return new SqliteAdapter(sqlitePath);
}
