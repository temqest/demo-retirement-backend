import express from "express";
import morgan from "morgan";
import { env } from "./config/env";
import { errorHandler, notFoundHandler } from "./middleware/error.middleware";
import {
  apiRateLimiter,
  corsMiddleware,
  helmetMiddleware,
  wafGuard,
} from "./middleware/security.middleware";
import { createPublicRouter } from "./routes/public.routes";

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);
  app.use(helmetMiddleware);
  app.use(corsMiddleware);
  app.use(express.json({ limit: "256kb" }));
  app.use(express.urlencoded({ extended: false, limit: "256kb" }));

  if (env.NODE_ENV !== "test") {
    app.use(morgan("short"));
  }

  app.use("/api/v1", apiRateLimiter);
  app.use("/api/v1", wafGuard);
  app.use("/api/v1", createPublicRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
