import { env } from "./config/env";
import { createApp } from "./app";

function bootstrap() {
  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(
      `[Project Retire API] Listening on http://localhost:${env.PORT} (${env.NODE_ENV}, db=${env.isPostgres ? "postgresql" : "sqlite"})`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[Project Retire API] Received ${signal}, shutting down...`);
    server.close(() => {
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

bootstrap();
