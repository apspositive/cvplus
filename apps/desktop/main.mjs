import { checkForUpdate } from "./updates.mjs";
import { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, safeStorage, shell } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { LicenseManager, createFileStorage, isProtectedSafeStorage, APP_VERSION } from "./license.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// Stable, human-readable app name and data directory on every platform
// (`~/Library/Application Support/CV Plus`, %APPDATA%\CV Plus, ~/.config/CV Plus).
app.setName("CV Plus");
const userDataDir = process.env.CVPLUS_USER_DATA || path.join(app.getPath("appData"), "CV Plus");
try {
  fs.mkdirSync(userDataDir, { recursive: true });
  app.setPath("userData", userDataDir);
} catch {
  // keep Electron's default userData directory if it cannot be created
}

let mainWindow = null;
let converterProcess = null;
let apiServer = null;
let licenseManager = null;

/**
 * On Linux, `safeStorage.isEncryptionAvailable()` can be true while the
 * selected backend is `basic_text` (a hard-coded password, no OS keyring —
 * effectively plaintext). `isProtectedSafeStorage` rejects that case so the
 * key stays memory-only.
 */
function hasProtectedStorage() {
  return isProtectedSafeStorage(safeStorage, process.platform);
}

function createLicenseManager() {
  const storageDir = path.join(app.getPath("userData"), "license");
  let encrypt;
  let decrypt;
  if (hasProtectedStorage()) {
    encrypt = (value) => safeStorage.encryptString(value).toString("base64");
    decrypt = (value) => safeStorage.decryptString(Buffer.from(value, "base64"));
  }
  const keyPersisted = Boolean(encrypt && decrypt);
  if (!keyPersisted) {
    console.warn(
      "[license] OS-protected storage is unavailable; the license key will be kept in memory for this session only.",
    );
  }
  // Installation ID is not secret; the key is only written when encrypted.
  const disk = createFileStorage(storageDir, { encrypt, decrypt });
  const storage = keyPersisted
    ? disk
    : {
        get: (name) => (name === "licenseKey" ? null : disk.get(name)),
        set: (name, value) => {
          if (name !== "licenseKey") disk.set(name, value);
        },
        remove: (name) => {
          if (name !== "licenseKey") disk.remove(name);
        },
        path: disk.path,
      };
  return new LicenseManager({
    storage,
    keyPersisted,
    appVersion: app.getVersion?.() || APP_VERSION,
    ...(app.isPackaged ? require("./build/identity.json") : {}),
    onChange: (snapshot) => {
      try {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send("cvplus:license-changed", snapshot);
        }
      } catch {
        // window may be gone
      }
    },
  });
}

/** Find a free loopback port for the embedded local API. */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function waitForExit(proc, timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null) return resolve();
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
      resolve();
    }, timeoutMs);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Locate a bundled converter binary (PyInstaller) or dev venv uvicorn. */
function converterCommand(rootDir) {
  const binName = process.platform === "win32" ? "cvplus-converter.exe" : "cvplus-converter";
  const candidates = [
    app.isPackaged ? path.join(process.resourcesPath, "converter", binName) : null,
    path.join(rootDir, "build", "converter", binName),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return { cmd: candidate, args: [], cwd: path.dirname(candidate) };
    }
  }
  // Dev convenience: run the Python venv's uvicorn directly from the repo.
  if (!app.isPackaged) {
    const repoRoot = path.resolve(__dirname, "..", "..");
    const venvPython =
      process.platform === "win32"
        ? path.join(repoRoot, "services", "converter", ".venv", "Scripts", "python.exe")
        : path.join(repoRoot, "services", "converter", ".venv", "bin", "python");
    if (fs.existsSync(venvPython)) {
      return {
        cmd: venvPython,
        args: ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1"],
        cwd: path.join(repoRoot, "services", "converter"),
      };
    }
  }
  return null;
}

async function startConverter(rootDir) {
  const port = await freePort();
  const spec = converterCommand(rootDir);
  const url = `http://127.0.0.1:${port}`;
  if (!spec) {
    // No bundled converter — allow an external one via CONVERTER_URL, else
    // the API still works for editing/AI and degrades conversion gracefully.
    return process.env.CONVERTER_URL || "http://127.0.0.1:8000";
  }
  try {
    converterProcess = spawn(spec.cmd, spec.args, {
      cwd: spec.cwd,
      env: {
        ...process.env,
        CONVERTER_PORT: String(port),
        PORT: String(port),
      },
      stdio: "ignore",
      windowsHide: true,
    });
    converterProcess.once("error", () => {
      converterProcess = null;
    });
  } catch {
    converterProcess = null;
    return process.env.CONVERTER_URL || "http://127.0.0.1:8000";
  }
  // Give uvicorn/PyInstaller a moment to bind; the API also degrades cleanly.
  await new Promise((r) => setTimeout(r, 600));
  return url;
}

function ensureJwtSecret() {
  try {
    const file = path.join(app.getPath("userData"), "jwt-secret");
    if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim();
    const secret = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(file, secret, { mode: 0o600 });
    return secret;
  } catch {
    return crypto.randomBytes(32).toString("hex");
  }
}

async function startLocalApi(rootDir) {
  const port = await freePort();
  const userData = app.getPath("userData");
  const dataDir = path.join(userData, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  const converterUrl = await startConverter(rootDir);
  const webDist = app.isPackaged
    ? path.join(process.resourcesPath, "web")
    : path.join(rootDir, "build", "web");

  process.env.PORT = String(port);
  process.env.DATA_DIR = dataDir;
  process.env.CLOUD_LOCAL_DIR = path.join(dataDir, "cloud");
  process.env.CONVERTER_URL = converterUrl;
  process.env.WEB_DIST = webDist;
  // Pre-installed templates live in the repo/bundle Templates/ folder.
  process.env.TEMPLATES_DIR = app.isPackaged
    ? path.join(process.resourcesPath, "templates")
    : path.resolve(rootDir, "..", "..", "Templates");
  process.env.JWT_SECRET = process.env.JWT_SECRET || ensureJwtSecret();
  process.env.SEED_DEMO = process.env.SEED_DEMO || "true";
  process.env.CVPLUS_EMBEDDED = "1";
  // The desktop app enforces the storefront license gate on its API.
  process.env.CVPLUS_DESKTOP_LICENSE = "1";
  if (licenseManager) registerLicenseBridge(licenseManager);

  const apiBundle = path.join(rootDir, "build", "api.cjs");
  if (!fs.existsSync(apiBundle)) {
    throw new Error(`API bundle not found at ${apiBundle}. Run scripts/build_desktop.mjs first.`);
  }
  const apiModule = require(apiBundle);
  if (process.env.SEED_DEMO !== "false") {
    try {
      apiModule.seedDemoData?.();
    } catch {
      // seeding is best-effort (demo accounts / sample CV)
    }
  }
  const api = apiModule.createApp();
  await new Promise((resolve, reject) => {
    apiServer = api.listen(port, "127.0.0.1", resolve);
    apiServer.once("error", reject);
  });
  return `http://127.0.0.1:${port}`;
}

/**
 * The local API runs in this same process. It receives a small bridge so
 * `/api/desktop/license*` routes delegate to the main-process LicenseManager
 * (which owns the device ID, the safeStorage-backed key, lease verification
 * and the heartbeat loop).
 */
function registerLicenseBridge(manager) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const apiModule = require("./build/api.cjs");
    apiModule.setLicenseBridge?.({
      snapshot: () => manager.snapshot(),
      activate: (key) => manager.activate(key),
      deactivate: () => manager.deactivate(),
      retry: () => manager.retry(),
    });
  } catch {
    // The API bundle validates the env flag and degrades gracefully.
  }
}

let checkingUpdate = false;
async function offerUpdate() {
  if (checkingUpdate) return;
  checkingUpdate = true;
  try {
    const { serverUrl, appVersion } = licenseManager.snapshot();
    const update = await checkForUpdate(serverUrl, appVersion);
    if (!update.available) {
      await dialog.showMessageBox({ message: update.version ? "CV Plus is up to date." : "No installer is published for this platform yet.", detail: "Installed version " + appVersion });
      return;
    }
    const choice = await dialog.showMessageBox({
      message: "CV Plus " + update.version + " is available",
      detail: "You have " + appVersion + ". Download the installer in your browser? Your existing license works with this version.",
      buttons: ["Download", "Later"], cancelId: 1, defaultId: 0,
    });
    if (choice.response === 0) await shell.openExternal(update.url);
  } catch {
    dialog.showErrorBox("Update check failed", "Check your internet connection and try again later.");
  } finally {
    checkingUpdate = false;
  }
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : []),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Help",
      submenu: [{ label: "Check for Updates…", click: offerUpdate }],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, ...(isMac ? [{ type: "separator" }, { role: "front" }] : [{ role: "close" }])],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const PRINT_PAGE_SIZES = { a4: "A4", a5: "A5", letter: "Letter", legal: "Legal" };

/**
 * Print the styled HTML export to PDF with Chromium — the same engine that
 * renders the preview — so exported PDFs match the HTML export exactly
 * (template CSS, colors, columns, inline images, @page settings).
 */
async function printHtmlToPdf(payload, event) {
  const html = typeof payload?.html === "string" ? payload.html : "";
  if (!html.trim()) throw new Error("No HTML content to print");
  const print = payload?.print ?? {};
  const filename =
    typeof payload?.filename === "string" && payload.filename ? payload.filename : "document.pdf";
  const paperSize = PRINT_PAGE_SIZES[String(print?.paperSize ?? "a4").toLowerCase()] ?? "A4";
  const landscape = print?.orientation === "landscape";
  const tmpPath = path.join(os.tmpdir(), `cvplus-print-${crypto.randomUUID()}.html`);
  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  try {
    fs.writeFileSync(tmpPath, html, "utf8");
    await printWindow.loadFile(tmpPath);
    // Wait for fonts/layout so styled templates render completely.
    await printWindow.webContents
      .executeJavaScript("document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true")
      .catch(() => true);
    const pdf = await printWindow.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      landscape,
      pageSize: paperSize,
    });
    const parent = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    const save = await dialog.showSaveDialog(parent, {
      title: "Export PDF",
      defaultPath: filename,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (save.canceled || !save.filePath) return { canceled: true };
    fs.writeFileSync(save.filePath, pdf);
    return { saved: true, path: save.filePath };
  } finally {
    if (!printWindow.isDestroyed()) printWindow.destroy();
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // temp file already gone
    }
  }
}

async function createWindow(url) {
  // CV Plus blue window backdrop (must match the web palette to avoid a flash).
  const bg = nativeTheme.shouldUseDarkColors ? "#071426" : "#f2f7fd";
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: bg,
    title: "CV Plus",
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target) && !target.startsWith(url)) {
      void shell.openExternal(target);
      return { action: "deny" };
    }
    return { action: "allow" };
  });
  mainWindow.webContents.on("will-navigate", (event, target) => {
    if (!target.startsWith(url)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(target)) void shell.openExternal(target);
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  await mainWindow.loadURL(url);
}

async function main() {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  ipcMain.handle("cvplus:print-pdf", (event, payload) => printHtmlToPdf(payload, event));
  ipcMain.handle("cvplus:license-status", () => licenseManager?.snapshot() ?? null);
  ipcMain.handle("cvplus:license-activate", (_event, key) => licenseManager?.activate(key));
  ipcMain.handle("cvplus:license-deactivate", () => licenseManager?.deactivate());
  ipcMain.handle("cvplus:license-retry", () => licenseManager?.retry());
  ipcMain.handle("cvplus:license-open", (_event, target) => {
    const url = licenseManager?.snapshot()?.[target === "portal" ? "portalUrl" : "purchaseUrl"];
    if (url) void shell.openExternal(url);
  });

  await app.whenReady();
  licenseManager = createLicenseManager();
  void licenseManager.bootstrap();
  const rootDir = path.dirname(fileURLToPath(import.meta.url));
  buildMenu();
  try {
    const url = await startLocalApi(rootDir);
    await createWindow(url);
  } catch (err) {
    dialog.showErrorBox(
      "CV Plus failed to start",
      `The local backend could not be started.\n\n${err instanceof Error ? err.message : String(err)}`,
    );
    app.quit();
    return;
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      // Reuse the running API server.
      void createWindow(apiServer ? `http://127.0.0.1:${apiServer.address().port}` : "http://127.0.0.1:4000");
    }
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("before-quit", () => {
    try {
      apiServer?.close();
    } catch {
      // ignore
    }
    try {
      licenseManager?.shutdown();
    } catch {
      // ignore
    }
    void waitForExit(converterProcess);
  });
}

main();
