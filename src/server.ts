import { env } from "./config/env";
import { createApp } from "./app";
import { createDatabaseAdapter } from "./db/adapter";
import { initializeSchema } from "./db/schema";
import { seedDatabase } from "./db/seed";
import { setActiveEncryptionKeyVersion } from "./lib/crypto";

async function bootstrap() {
  const db = createDatabaseAdapter();
  await initializeSchema(db);

  if (env.SEED_DEMO_DATA) {
    await seedDatabase(db);
  }

  const kmsRow = await db.queryOne<{ version: number }>(
    "SELECT version FROM managed_keys WHERE id = $1",
    ["kms-rds"]
  );
  if (kmsRow) {
    setActiveEncryptionKeyVersion(Number(kmsRow.version));
  }

  const app = createApp(db);
  const server = app.listen(env.PORT, () => {
    console.log(
      `[Project Retire API] Listening on http://0.0.0.0:${env.PORT} (${env.NODE_ENV}, db=${db.engine}, ssl=${db.sslEnabled}, seed=${env.SEED_DEMO_DATA}, demoAutoProvision=${env.DEMO_AUTO_PROVISION})`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[Project Retire API] Received ${signal}, shutting down...`);
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  console.error("[Project Retire API] Fatal startup error:", err);
  process.exit(1);
});
