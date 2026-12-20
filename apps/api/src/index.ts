import path from "node:path";
import { pathToFileURL } from "node:url";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import { CONVERTER_URL, CORS_ORIGINS, DATA_DIR, PORT } from "./config";
import { clearStaleBuckets } from "./auth/rate-limit";
import { seedDemoData } from "./seed";
export { seedDemoData } from "./seed";
import adminRouter from "./routes/admin";
import activityRouter from "./routes/activity";
import aiRouter from "./routes/ai";
import authRouter from "./routes/auth";
import cloudRouter from "./routes/cloud";
import bundleRouter from "./routes/bundle";
import convertRouter from "./routes/convert";
import filesRouter from "./routes/files";
import foldersRouter from "./routes/folders";
import healthRouter from "./routes/health";
import hrRouter from "./routes/hr";
import meRouter from "./routes/me";
import messagesRouter from "./routes/messages";
import oauthRouter from "./routes/oauth";
import projectsRouter from "./routes/projects";
import publishRouter from "./routes/publish";
import shareRouter from "./routes/share";
import sourceControlRouter from "./routes/sourcecontrol";
import structureRouter from "./routes/structure";
import templatesRouter from "./routes/templates";
import versioningRouter from "./routes/versioning";
import { HttpError, errorMiddleware } from "./utils/errors";
import {
  desktopLicenseEnabled,
  isTrustedLicenseRequest,
  licenseRouter,
  requireDesktopLicense,
  setLicenseBridge,
} from "./license";

export { setLicenseBridge } from "./license";
export type { LicenseBridge, LicenseSnapshot } from "./license";

export function createApp(): Express {
  const app = express();
  // CORS is configured at creation time from the current flag. In the desktop
  // app, never send permissive CORS headers: requests must be same-origin (or
  // no-Origin native requests from Electron's main process).
  if (desktopLicenseEnabled()) {
    app.use(cors({ origin: false }));
  } else {
    app.use(cors(CORS_ORIGINS.length > 0 ? { origin: CORS_ORIGINS, credentials: true } : {}));
  }
  // Refuse cross-origin API calls from unrelated pages / untrusted renderers
  // in the desktop app, before any route can act on them. The flag is checked
  // per request so a single app instance follows the runtime mode.
  app.use("/api", (req, res, next) => {
    if (!desktopLicenseEnabled()) return next();
    if (!isTrustedLicenseRequest(req)) {
      if (req.path === "/health") return next();
      return next(new HttpError(403, "License requests must come from the CV Plus app."));
    }
    next();
  });
  app.use(express.json({ limit: "25mb" }));
  app.use(cookieParser());

  // Mount order matters: health before the greedy "/:id" project routes.
  app.use("/api", healthRouter);
  app.use("/api", licenseRouter);
  // Desktop builds gate every other API route on an active license (after the
  // license + health routes, before everything else).
  app.use("/api", requireDesktopLicense);
  app.use("/api", authRouter);
  app.use("/api", oauthRouter);
  app.use("/api", meRouter);
  app.use("/api", adminRouter);
  app.use("/api", activityRouter);
  app.use("/api", convertRouter);
  app.use("/api", aiRouter);
  app.use("/api", templatesRouter);
  app.use("/api", cloudRouter);
  app.use("/api", bundleRouter);
  app.use("/api", structureRouter);
  app.use("/api", filesRouter);
  app.use("/api", foldersRouter);
  app.use("/api", projectsRouter);
  app.use("/api", sourceControlRouter);
  app.use("/api", versioningRouter);
  app.use("/api", publishRouter);
  app.use("/api", shareRouter);
  app.use("/api", hrRouter);
  app.use("/api", messagesRouter);

  // Desktop / single-origin deployment: serve the built web app from the same
  // origin as /api when WEB_DIST points at apps/web/dist.
  const webDist = process.env.WEB_DIST?.trim();
  if (webDist) {
    const distDir = path.resolve(webDist);
    app.use(express.static(distDir));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api")) return next();
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.use((_req, _res, next) => next(new HttpError(404, "Not found")));
  app.use(errorMiddleware);
  return app;
}

export const app = createApp();

// Listen only when run directly (tsx src/index.ts), not when imported by tests.
const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain && process.env.NODE_ENV !== "test" && process.env.CVPLUS_EMBEDDED !== "1") {
  seedDemoData();
  // Periodically drop stale rate-limit buckets.
  const bucketTimer = setInterval(clearStaleBuckets, 60_000);
  bucketTimer.unref();

  app.listen(PORT, () => {
    console.log(`[api] CVgood API listening on http://127.0.0.1:${PORT}`);
    console.log(`[api] data dir: ${DATA_DIR}`);
    console.log(`[api] converter: ${CONVERTER_URL}`);
  });
}
