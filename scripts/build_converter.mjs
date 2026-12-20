#!/usr/bin/env node
/**
 * Build a standalone converter executable with PyInstaller and place it at
 * apps/desktop/build/converter/cvplus-converter(.exe).
 *
 * Requires a Python 3.9+ interpreter. Set PYTHON=/path/to/python to choose
 * one. The desktop app falls back to an external converter when this binary
 * is absent, so this step is optional for development.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const converterDir = path.join(root, "services", "converter");
const venvDir = path.join(converterDir, ".venv-build");
const workDir = path.join(converterDir, ".pyinstaller");
const distDir = path.join(root, "apps", "desktop", "build", "converter");
const isWindows = process.platform === "win32";

function run(cmd, args, options = {}) {
  console.log(`\n> ${cmd} ${args.join(" ")}`);
  const result = spawnSync(cmd, args, {
    cwd: options.cwd ?? root,
    stdio: options.capture ? "pipe" : "inherit",
    encoding: "utf8",
    shell: isWindows,
    env: process.env,
  });
  if (result.status !== 0) {
    if (options.capture) {
      process.stderr.write(result.stderr ?? "");
      process.stdout.write(result.stdout ?? "");
    }
    process.exit(result.status ?? 1);
  }
  return result;
}

function findPython() {
  const candidates = [
    process.env.PYTHON,
    "/usr/bin/python3",
    "/opt/homebrew/bin/python3",
    isWindows ? "python" : "python3",
    "python",
  ].filter(Boolean);
  for (const cmd of candidates) {
    const check = spawnSync(cmd, ["-c", "import sys; print(sys.version_info[0])"], {
      encoding: "utf8",
      shell: isWindows,
    });
    if (check.status === 0 && Number(check.stdout.trim()) >= 3) return cmd;
  }
  return null;
}

const python = findPython();
if (!python) {
  console.error("error: no Python 3 interpreter found (set PYTHON=/path/to/python)");
  process.exit(1);
}

const venvPython = isWindows
  ? path.join(venvDir, "Scripts", "python.exe")
  : path.join(venvDir, "bin", "python");

if (!existsSync(venvPython)) {
  console.log("Creating converter build virtualenv…");
  run(python, ["-m", "venv", venvDir]);
}
run(venvPython, ["-m", "pip", "install", "--quiet", "--upgrade", "pip"]);
run(venvPython, [
  "-m",
  "pip",
  "install",
  "--quiet",
  "-r",
  path.join(converterDir, "requirements.txt"),
  "pyinstaller",
]);

rmSync(workDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
mkdirSync(workDir, { recursive: true });

run(
  venvPython,
  [
    "-m",
    "PyInstaller",
    "--noconfirm",
    "--clean",
    "--onefile",
    "--name",
    "cvplus-converter",
    "--paths",
    converterDir,
    "--hidden-import",
    "app.main",
    "--collect-submodules",
    "app",
    "--collect-submodules",
    "uvicorn",
    "--collect-submodules",
    "fastapi",
    "--collect-submodules",
    "pydantic",
    "--collect-data",
    "reportlab",
    "--distpath",
    distDir,
    "--workpath",
    path.join(workDir, "work"),
    "--specpath",
    workDir,
    path.join(converterDir, "desktop_entry.py"),
  ],
  { cwd: converterDir },
);

console.log(`\nConverter binary built in ${distDir}`);
