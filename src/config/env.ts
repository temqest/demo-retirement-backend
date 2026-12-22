import "dotenv/config";
import fs from "fs";
import path from "path";
import type { ConnectionOptions } from "tls";
import { z } from "zod";

const optionalBool = z
  .string()
  .optional()
  .transform((v) => {
    if (v === undefined || v.trim() === "") return undefined;
    return v.trim().toLowerCase() === "true";
  });

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:3000,http://127.0.0.1:3000"),
  DATABASE_URL: z.string().optional(),
  DATABASE_SSL: z.enum(["auto", "true", "false"]).default("auto"),
  DATABASE_SSL_REJECT_UNAUTHORIZED: optionalBool,
  DATABASE_SSL_CA_PATH: z.string().optional(),
  SQLITE_PATH: z.string().default("./data/project-retire.db"),
  JWT_ACCESS_SECRET: z
    .string()
    .min(16)
    .default("dev-project-retire-access-secret-change-in-prod-32chars"),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16)
    .default("dev-project-retire-refresh-secret-change-in-prod-32chars"),
  JWT_ACCESS_TTL: z.string().default("30m"),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  MASTER_ENCRYPTION_KEY: z
    .string()
    .min(16)
    .default("dev-project-retire-kms-master-key-change-in-prod-32chars"),
  SEED_DEMO_DATA: optionalBool,
  DEMO_AUTO_PROVISION: optionalBool,
  REQUIRE_ADMIN_MFA_STEP_UP: z
    .string()
    .default("false")
    .transform((v) => v.trim().toLowerCase() === "true"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error(
    "Invalid environment configuration:",
    parsed.error.flatten().fieldErrors
  );
  process.exit(1);
}

const data = parsed.data;

if (
  data.NODE_ENV === "production" &&
  (data.JWT_ACCESS_SECRET.startsWith("dev-") ||
    data.JWT_REFRESH_SECRET.startsWith("dev-") ||
    data.MASTER_ENCRYPTION_KEY.startsWith("dev-"))
) {
  console.error(
    "Refusing to start in production with default development secrets."
  );
  process.exit(1);
}

export interface PostgresSslResolveOptions {
  mode: "auto" | "true" | "false";
  nodeEnv: string;
  rejectUnauthorized?: boolean;
  caPath?: string;
}

export function resolvePostgresSslConfig(
  databaseUrl: string,
  options: PostgresSslResolveOptions
): false | ConnectionOptions {
  if (options.mode === "false") {
    return false;
  }

  const requiresSslByUrl =
    /rds\.amazonaws\.com/i.test(databaseUrl) ||
    /[?&]sslmode=(require|verify-ca|verify-full)/i.test(databaseUrl);

  const shouldUseSsl =
    options.mode === "true" ||
    options.nodeEnv === "production" ||
    requiresSslByUrl;

  if (!shouldUseSsl) {
    return false;
  }

  const caPath = options.caPath?.trim();
  if (caPath) {
    const resolvedCaPath = path.resolve(process.cwd(), caPath);
    const ca = fs.readFileSync(resolvedCaPath, "utf8");
    return {
      ca,
      rejectUnauthorized: options.rejectUnauthorized ?? true,
    };
  }

  return {
    rejectUnauthorized: options.rejectUnauthorized ?? false,
  };
}

export const env = {
  ...data,
  SEED_DEMO_DATA: data.SEED_DEMO_DATA ?? data.NODE_ENV !== "production",
  DEMO_AUTO_PROVISION:
    data.DEMO_AUTO_PROVISION ?? data.NODE_ENV !== "production",
  corsOrigins: data.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  resolvedSqlitePath:
    data.SQLITE_PATH === ":memory:"
      ? ":memory:"
      : path.resolve(process.cwd(), data.SQLITE_PATH),
  isPostgres: Boolean(
    data.DATABASE_URL &&
      (data.DATABASE_URL.startsWith("postgres://") ||
        data.DATABASE_URL.startsWith("postgresql://"))
  ),
};
