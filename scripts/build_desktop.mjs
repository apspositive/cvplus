#!/usr/bin/env node
/**
 * Build the desktop payload shared by all platforms:
 *   1. build apps/web (Vite → apps/web/dist)
 *   2. copy the web build to apps/desktop/build/web
 *   3. bundle apps/api into a single CommonJS file (apps/desktop/build/api.cjs)
 *      so Electron can run the local API with no external Node install.
 *
 * The Python converter binary (apps/desktop/build/converter) is optional and
 * built separately by scripts/build_converter.mjs.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync, cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const isWindows = process.platform === "win32";

function run(cmd, args, cwd = root) {
  console.log(`\n> ${cmd} ${args.join(" ")}`);
  const result = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: isWindows });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const env = process.env;
const release = env.SL_RELEASE === "1" || env.NOTARIZE === "1" || env.SL_RELEASE_ORIGIN || env.SL_RELEASE_PUBLIC_KEY;
const identity = release
  ? (await import("./release-identity.mjs")).releaseIdentity(env)
  : null;

// 1. Web build (tsc --noEmit && vite build)
run(isWindows ? "npm.cmd" : "npm", ["run", "build", "--workspace", "@cvgood/web"]);

// 2. Copy web dist into the desktop build directory.
const buildDir = path.join(root, "apps", "desktop", "build");
mkdirSync(buildDir, { recursive: true });
writeFileSync(path.join(buildDir, "identity.json"), JSON.stringify(identity));
const webSource = path.join(root, "apps", "web", "dist");
if (!existsSync(webSource)) {
  console.error(`error: web build output not found at ${webSource}`);
  process.exit(1);
}
const webTarget = path.join(buildDir, "web");
rmSync(webTarget, { recursive: true, force: true });
cpSync(webSource, webTarget, { recursive: true });
// Keep an (empty) converter directory so electron-builder's extraResources
// entry is always valid, even when the Python binary was not built.
mkdirSync(path.join(buildDir, "converter"), { recursive: true });
console.log(`\nCopied web build → ${webTarget}`);

// 3. Bundle the API into a single CJS file for Electron's main process.
const esbuild = path.join(root, "node_modules", ".bin", isWindows ? "esbuild.cmd" : "esbuild");
run(esbuild, [
  "apps/api/src/index.ts",
  "--bundle",
  "--platform=node",
  "--format=cjs",
  "--target=node20",
  "--outfile=apps/desktop/build/api.cjs",
  "--log-level=warning",
  "--define:import.meta.url=\"'file:///'\"",
]);

console.log("\nDesktop payload ready:");
console.log("  apps/desktop/build/web");
console.log("  apps/desktop/build/api.cjs");
const converterBin = path.join(buildDir, "converter", isWindows ? "cvplus-converter.exe" : "cvplus-converter");
console.log(
  existsSync(converterBin)
    ? `  ${converterBin}`
    : "  converter binary not present (optional: run scripts/build_converter.mjs to embed it)",
);
