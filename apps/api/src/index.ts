import { pathToFileURL } from "node:url";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import { CONVERTER_URL, CORS_ORIGINS, DATA_DIR, PORT } from "./config";
import { clearStaleBuckets } from "./auth/rate-limit";
import { seedDemoData } from "./seed";
import adminRouter from "./routes/admin";
import activityRouter from "./routes/activity";
import aiRouter from "./routes/ai";
import authRouter from "./routes/auth";
import cloudRouter from "./routes/cloud";
import convertRouter from "./routes/convert";
import filesRouter from "./routes/files";
import healthRouter from "./routes/health";
import hrRouter from "./routes/hr";
import meRouter from "./routes/me";
import messagesRouter from "./routes/messages";
import oauthRouter from "./routes/oauth";
import projectsRouter from "./routes/projects";
import publishRouter from "./routes/publish";
import sourceControlRouter from "./routes/sourcecontrol";
import structureRouter from "./routes/structure";
import versioningRouter from "./routes/versioning";
import { HttpError, errorMiddleware } from "./utils/errors";
import { logger } from "./utils/logger";

export function createApp(): Express {
  const app = express();
  // In production restrict browser origins via CORS_ORIGINS; local dev allows all.
  app.use(cors(CORS_ORIGINS.length > 0 ? { origin: CORS_ORIGINS, credentials: true } : {}));
  app.use(express.json({ limit: "25mb" }));
  app.use(cookieParser());

  // Request logging: method, path, status and duration.
  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      logger.info(`${req.method} ${req.originalUrl} → ${res.statusCode} (${Date.now() - start}ms)`);
    });
    next();
  });

  // Mount order matters: health before the greedy "/:id" project routes.
  app.use("/api", healthRouter);
  app.use("/api", authRouter);
  app.use("/api", oauthRouter);
  app.use("/api", meRouter);
  app.use("/api", adminRouter);
  app.use("/api", activityRouter);
  app.use("/api", convertRouter);
  app.use("/api", aiRouter);
  app.use("/api", cloudRouter);
  app.use("/api", structureRouter);
  app.use("/api", filesRouter);
  app.use("/api", projectsRouter);
  app.use("/api", sourceControlRouter);
  app.use("/api", versioningRouter);
  app.use("/api", publishRouter);
  app.use("/api", hrRouter);
  app.use("/api", messagesRouter);

  app.use((_req, _res, next) => next(new HttpError(404, "Not found")));
  app.use(errorMiddleware);
  return app;
}

export const app = createApp();

// Listen only when run directly (tsx src/index.ts), not when imported by tests.
const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain && process.env.NODE_ENV !== "test") {
  seedDemoData();
  // Periodically drop stale rate-limit buckets.
  const bucketTimer = setInterval(clearStaleBuckets, 60_000);
  bucketTimer.unref();

  // Log anything that escapes the request pipeline so failures are traceable.
  process.on("unhandledRejection", (reason) => {
    logger.error("Unhandled promise rejection", reason instanceof Error ? reason : new Error(String(reason)));
  });
  process.on("uncaughtException", (err) => {
    logger.error("Uncaught exception", err);
  });

  app.listen(PORT, () => {
    logger.info(`CVgood API listening on http://127.0.0.1:${PORT}`);
    logger.info(`data dir: ${DATA_DIR}`);
    logger.info(`converter: ${CONVERTER_URL}`);
  });
}
