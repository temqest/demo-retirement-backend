import { env } from "./config/env";
import { createApp } from "./app";
import { createDatabaseAdapter } from "./db/adapter";
import { initializeSchema } from "./db/schema";
import { seedDatabase } from "./db/seed";

async function bootstrap() {
  const db = createDatabaseAdapter();
  await initializeSchema(db);
  await seedDatabase(db);

  const app = createApp(db);
  const server = app.listen(env.PORT, () => {
    console.log(
      `[Project Retire API] Listening on http://localhost:${env.PORT} (${env.NODE_ENV}, db=${db.engine})`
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
