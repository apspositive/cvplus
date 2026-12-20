/**
 * Google Gemini online (Browser / Gemini web) provider.
 *
 * Mirrors Interview Assistant's browser mode: launches a Chromium-based
 * browser with a dedicated persistent profile, drives gemini.google.com over
 * the Chrome DevTools Protocol, types the prompt, sends it and extracts the
 * rendered answer. No API key is required — Google sign-in is completed once
 * via "Open to sign in" and the profile is reused.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { DATA_DIR } from "../config";
import { DEFAULT_BROWSER_CHAT_URL } from "./providerMeta";
import type { BrowserSettings } from "./settings";

interface BrowserState {
  url?: string;
  title?: string;
  editor?: boolean;
  editorText?: string;
  signedOut?: boolean;
  accountSignedIn?: boolean;
  welcome?: boolean;
  consent?: boolean;
  confirmNewChat?: boolean;
  conversation?: number;
  send?: boolean;
  fileInputs?: number;
  generating?: boolean;
  responseText?: string;
}

interface RunningBrowser {
  proc: ChildProcess;
  port: number;
  profileDir: string;
  executable: string;
  background: boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ */
/* Page scripts (ported from Interview Assistant)                      */
/* ------------------------------------------------------------------ */

const HELPERS = String.raw`
const iaBT = String.fromCharCode(96);
const iaFENCE = iaBT + iaBT + iaBT;
const iaNorm = (s) => (s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const iaVisible = (el) => {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  const style = window.getComputedStyle(el);
  return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
};
const iaButtons = () => Array.from(document.querySelectorAll('button, [role="button"], a'));
const iaEditor = () => {
  const selectors = [
    'rich-textarea [contenteditable="true"]',
    'rich-textarea div[role="textbox"]',
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
    'textarea'
  ];
  for (const selector of selectors) {
    for (const element of document.querySelectorAll(selector)) {
      if (iaVisible(element)) return element;
    }
  }
  return null;
};
const iaEditorText = () => {
  const editor = iaEditor();
  if (!editor) return '';
  if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') return editor.value || '';
  return editor.innerText || '';
};
function iaWalkChildren(node) {
  return Array.from(node.childNodes).map(iaWalk).join('');
}
function iaWalk(node) {
  if (!node) return '';
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const tag = node.tagName.toLowerCase();
  if (tag === 'script' || tag === 'style' || tag === 'button' || tag === 'svg') return '';
  if (tag === 'pre') {
    const codeEl = node.querySelector('code');
    const raw = ((codeEl || node).innerText || '').replace(/\n$/, '');
    const match = ((codeEl && codeEl.className) || '').match(/language-([\w-]+)/);
    return '\n' + iaFENCE + (match ? match[1] : '') + '\n' + raw + '\n' + iaFENCE + '\n';
  }
  if (tag === 'code') return iaBT + (node.innerText || '') + iaBT;
  if (tag === 'br') return '\n';
  if (/^h[1-6]$/.test(tag)) {
    const heading = iaNorm(node.innerText);
    if (/^Gemini said$/i.test(heading)) return '';
    return '\n' + '#'.repeat(Number(tag[1])) + ' ' + heading + '\n';
  }
  if (tag === 'li') {
    const ordered = node.parentElement && node.parentElement.tagName.toLowerCase() === 'ol';
    return '\n' + (ordered ? '1. ' : '- ') + iaNorm(node.innerText);
  }
  if (tag === 'p') return '\n' + iaWalkChildren(node) + '\n';
  if (tag === 'ul' || tag === 'ol') return '\n' + iaWalkChildren(node) + '\n';
  if (tag === 'table') return '\n' + (node.innerText || '') + '\n';
  return iaWalkChildren(node);
}
const iaMarkdown = (node) => {
  let out = iaWalk(node);
  out = out.replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return out.replace(/^Gemini said\s*/i, '').trim();
};
const iaResponseText = () => {
  const selectors = [
    'model-response .model-response-text',
    'model-response message-content',
    'model-response .markdown',
    'model-response',
    'message-content.model-response-text',
    '[data-test-id="model-response"] .markdown',
    '.conversation-container.model .markdown',
    '.response-container .markdown'
  ];
  const found = [];
  for (const selector of selectors) {
    for (const element of document.querySelectorAll(selector)) {
      if (!found.includes(element) && iaNorm(element.innerText).length > 0) found.push(element);
    }
  }
  if (found.length === 0) {
    for (const element of document.querySelectorAll('message-content, .markdown')) {
      if (!found.includes(element) && iaNorm(element.innerText).length > 20) found.push(element);
    }
  }
  if (found.length === 0) return '';
  return iaMarkdown(found[found.length - 1]);
};
const iaState = () => {
  const editor = iaEditor();
  const buttons = iaButtons();
  const send = buttons.find((button) => /send|submit/i.test((button.getAttribute('aria-label') || '') + ' ' + iaNorm(button.innerText)) && !button.disabled && iaVisible(button));
  const stop = buttons.find((button) => /stop|cancel response/i.test(button.getAttribute('aria-label') || '') && iaVisible(button));
  const bodyText = document.body.innerText || '';
  const anonymousAccount = /Sign in to save activity/i.test(bodyText);
  const onSignInPage = location.hostname.includes('accounts.google.com');
  const consent = /Before you continue to Google|We use cookies/i.test(bodyText)
    || buttons.some((button) => /^(accept all|reject all)$/i.test(iaNorm(button.innerText || button.getAttribute('aria-label'))));
  const confirmNewChat = /Clear current chat & create new one\?/i.test(bodyText);
  const welcome = consent || confirmNewChat || buttons.some((button) => /^(continue|got it|i agree|accept|not now|maybe later|skip|start chatting|ok|allow|agree)$/i.test(iaNorm(button.innerText || button.getAttribute('aria-label'))));
  return {
    url: location.href,
    title: document.title,
    editor: !!editor,
    editorText: iaEditorText(),
    signedOut: onSignInPage || (!editor && !!document.querySelector('a[href*="ServiceLogin"], a[href*="signin"]')),
    accountSignedIn: !onSignInPage && !anonymousAccount,
    welcome: welcome,
    consent: consent,
    confirmNewChat: confirmNewChat,
    conversation: document.querySelectorAll('model-response, user-query, .conversation-container').length,
    send: !!send,
    fileInputs: document.querySelectorAll('input[type="file"]').length,
    generating: !!stop,
    responseText: iaResponseText()
  };
};
`;

function script(body: string): string {
  return `(() => { ${HELPERS}\n${body}\n})()`;
}

const STATE_SCRIPT = script("return iaState();");

const DISMISS_SCRIPT = script(String.raw`
const clicked = [];
const norm = (element) => iaNorm(element.innerText || element.getAttribute('aria-label'));
const bodyText = document.body.innerText || '';
if (/Clear current chat & create new one\?/i.test(bodyText)) {
  const confirm = iaButtons().find((button) => /^new chat$/i.test(norm(button)));
  if (confirm) {
    try { confirm.click(); clicked.push('confirm new chat'); } catch (error) {}
    return { clicked: clicked.length, labels: clicked };
  }
}
if (/Before you continue to Google|We use cookies/i.test(bodyText)) {
  const reject = iaButtons().find((button) => /^reject all$/i.test(norm(button)));
  if (reject) {
    try { reject.click(); clicked.push('reject all'); } catch (error) {}
  } else {
    const accept = iaButtons().find((button) => /^accept all$/i.test(norm(button)));
    if (accept) {
      try { accept.click(); clicked.push('accept all'); } catch (error) {}
    }
  }
  if (clicked.length > 0) return { clicked: clicked.length, labels: clicked };
}
for (const button of iaButtons()) {
  const text = norm(button);
  if (/^(continue|got it|i agree|accept|not now|maybe later|skip|start chatting|ok|allow|agree)$/i.test(text)) {
    try {
      button.click();
      clicked.push(text);
    } catch (error) {}
  }
}
return { clicked: clicked.length, labels: clicked };
`);

const NEW_CHAT_SCRIPT = script(String.raw`
const button = iaButtons().find((element) => /new chat|new conversation/i.test((element.getAttribute('aria-label') || '') + ' ' + iaNorm(element.innerText)));
if (!button) return false;
button.click();
return true;
`);

const SIGN_IN_SCRIPT = script(String.raw`
const button = iaButtons().find((element) => /^sign in$/i.test(iaNorm(element.innerText || element.getAttribute('aria-label'))));
if (!button) return false;
button.click();
return true;
`);

const FOCUS_EDITOR_SCRIPT = script(String.raw`
const editor = iaEditor();
if (!editor) return false;
editor.focus();
if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
  editor.select();
} else {
  const range = document.createRange();
  range.selectNodeContents(editor);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}
return true;
`);

const SEND_BUTTON_POINT_SCRIPT = script(String.raw`
const button = iaButtons().find((element) => /send|submit/i.test(element.getAttribute('aria-label') || '') && !element.disabled && iaVisible(element));
if (!button) return { found: false };
const rect = button.getBoundingClientRect();
return {
  found: true,
  x: rect.left + rect.width / 2,
  y: rect.top + rect.height / 2
};
`);

const SEND_BUTTON_SCRIPT = script(String.raw`
const button = iaButtons().find((element) => /send|submit/i.test(element.getAttribute('aria-label') || '') && !element.disabled && iaVisible(element));
if (!button) return false;
button.click();
return true;
`);

const FOCUS_EDITOR_END_SCRIPT = script(String.raw`
const editor = iaEditor();
if (!editor) return false;
editor.focus();
if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
  const length = (editor.value || '').length;
  editor.setSelectionRange(length, length);
} else {
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}
return true;
`);

/* ------------------------------------------------------------------ */
/* Chrome DevTools Protocol connection                                 */
/* ------------------------------------------------------------------ */

class CDPConnection {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }
  >();

  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on("message", (data: unknown) => {
      let text = "";
      if (typeof data === "string") text = data;
      else if (Buffer.isBuffer(data)) text = data.toString("utf8");
      else if (Array.isArray(data)) text = Buffer.concat(data as Buffer[]).toString("utf8");
      else text = String(data);
      let msg: { id?: number; result?: unknown; error?: { message?: string } };
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (typeof msg.id !== "number") return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.error) entry.reject(new Error(msg.error.message ?? "Browser automation command failed"));
      else entry.resolve(msg.result);
    });
    ws.on("close", () => {
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error("The browser automation connection was closed."));
      }
      this.pending.clear();
    });
    ws.on("error", () => {
      // close handler rejects pending requests
    });
  }

  static connect(wsUrl: string): Promise<CDPConnection> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, {
        headers: { Origin: "http://localhost" },
        perMessageDeflate: false,
      });
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error("The browser did not answer a DevTools connection in time."));
      }, 10_000);
      ws.once("open", () => {
        clearTimeout(timer);
        resolve(new CDPConnection(ws));
      });
      ws.once("error", (err: Error) => {
        clearTimeout(timer);
        reject(new Error(`Browser automation connection failed: ${err?.message ?? "unknown error"}`));
      });
    });
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 30_000,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Browser automation ${method} timed out.`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      try {
        this.ws.send(JSON.stringify({ id, method, params }), (err?: Error) => {
          if (!err) return;
          const entry = this.pending.get(id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(id);
            entry.reject(new Error(`Browser automation send failed: ${err.message}`));
          }
        });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error(`Browser automation send failed: ${(err as Error).message}`));
      }
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function evaluate<T>(conn: CDPConnection, expression: string, timeoutMs = 20_000): Promise<T> {
  const res = await conn.send<{
    result?: { value?: unknown };
    exceptionDetails?: { text?: string; exception?: { description?: string } };
  }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
  if (res.exceptionDetails) {
    throw new Error(
      res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "Browser page script failed",
    );
  }
  return res.result?.value as T;
}

/* ------------------------------------------------------------------ */
/* Browser discovery / launch                                          */
/* ------------------------------------------------------------------ */

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function expandHome(value: string): string {
  return value.startsWith("~") ? path.join(os.homedir(), value.slice(1)) : value;
}

interface BrowserCandidate {
  name: string;
  path: string;
  managed: boolean;
}

function isExecutableFile(candidate: string): boolean {
  try {
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) return false;
    if (process.platform === "win32") return true;
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function customCandidates(custom: string | undefined): BrowserCandidate[] {
  const customPath = custom?.trim();
  if (!customPath) return [];
  const full = expandHome(customPath);
  const out: string[] = [];
  try {
    if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
      const base = path.basename(full).replace(/\.app$/i, "");
      out.push(path.join(full, "Contents", "MacOS", base));
      out.push(path.join(full, "chrome.exe"));
      out.push(path.join(full, "chrome"));
      out.push(path.join(full, "Chromium"));
    }
  } catch {
    // fall through to the literal path
  }
  out.push(full);
  return out.map((candidate) => ({ name: path.basename(candidate), path: candidate, managed: false }));
}

/** Playwright cache roots per platform (where `playwright install chromium` lands). */
function playwrightRoots(): string[] {
  const roots: string[] = [];
  const configured = process.env["PLAYWRIGHT_BROWSERS_PATH"]?.trim();
  if (configured && configured !== "0") roots.push(expandHome(configured));
  const home = os.homedir();
  if (process.platform === "darwin") roots.push(path.join(home, "Library", "Caches", "ms-playwright"));
  else if (process.platform === "win32") {
    const local = process.env["LOCALAPPDATA"] ?? path.join(home, "AppData", "Local");
    roots.push(path.join(local, "ms-playwright"));
  } else roots.push(path.join(home, ".cache", "ms-playwright"));
  return roots;
}

function walkForChromium(dir: string, depth: number, out: BrowserCandidate[]): void {
  if (depth > 5) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.includes("headless")) continue;
      walkForChromium(full, depth + 1, out);
    } else if (entry.isFile()) {
      const base = entry.name.replace(/\.exe$/i, "");
      if (base === "Chromium" || base === "chrome" || base === "Google Chrome for Testing") {
        out.push({ name: "Playwright Chromium", path: full, managed: true });
      }
    }
  }
}

/** Locate the Playwright-managed full Chromium (never the headless shell). */
export function playwrightChromium(): BrowserCandidate | null {
  for (const root of playwrightRoots()) {
    let entries: string[];
    try {
      entries = fs.readdirSync(root).filter((name) => name.startsWith("chromium-")).sort().reverse();
    } catch {
      continue;
    }
    for (const entry of entries) {
      const directory = path.join(root, entry);
      const relative = [
        // macOS
        "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
        "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium",
        "chrome-mac-x64/Chromium.app/Contents/MacOS/Chromium",
        "chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        // Windows
        "chrome-win/chrome.exe",
        "chrome-win64/chrome.exe",
        "chrome-win/Google Chrome for Testing.exe",
        "chrome-win64/Google Chrome for Testing.exe",
        // Linux
        "chrome-linux/chrome",
        "chrome-linux64/chrome",
      ];
      for (const rel of relative) {
        const candidate = path.join(directory, rel);
        if (isExecutableFile(candidate)) {
          return { name: "Playwright Chromium", path: candidate, managed: true };
        }
      }
      // Playwright occasionally changes the layout — bounded fallback search.
      const found: BrowserCandidate[] = [];
      walkForChromium(directory, 0, found);
      if (found.length > 0) return found[0];
    }
  }
  return null;
}

function browserCandidates(custom?: string): BrowserCandidate[] {
  const out: BrowserCandidate[] = [...customCandidates(custom)];
  if (process.platform === "darwin") {
    const names = [
      "Google Chrome",
      "Google Chrome Beta",
      "Google Chrome Canary",
      "Chromium",
      "Brave Browser",
      "Microsoft Edge",
      "Vivaldi",
      "Opera",
    ];
    for (const name of names) {
      out.push({ name, path: path.join("/Applications", `${name}.app`, "Contents", "MacOS", name), managed: false });
      out.push({
        name,
        path: path.join(os.homedir(), "Applications", `${name}.app`, "Contents", "MacOS", name),
        managed: false,
      });
    }
  } else if (process.platform === "win32") {
    const roots = [process.env["PROGRAMFILES"], process.env["PROGRAMFILES(X86)"], process.env["LOCALAPPDATA"]].filter(
      (root): root is string => Boolean(root),
    );
    for (const root of roots) {
      out.push({ name: "Google Chrome", path: path.join(root, "Google", "Chrome", "Application", "chrome.exe"), managed: false });
      out.push({ name: "Chromium", path: path.join(root, "Chromium", "Application", "chrome.exe"), managed: false });
      out.push({
        name: "Brave Browser",
        path: path.join(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        managed: false,
      });
      out.push({ name: "Microsoft Edge", path: path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"), managed: false });
    }
  } else {
    const entries: [string, string][] = [
      ["Google Chrome", "/usr/bin/google-chrome"],
      ["Google Chrome", "/usr/bin/google-chrome-stable"],
      ["Chromium", "/usr/bin/chromium"],
      ["Chromium", "/usr/bin/chromium-browser"],
      ["Chromium", "/snap/bin/chromium"],
      ["Brave Browser", "/usr/bin/brave-browser"],
      ["Microsoft Edge", "/usr/bin/microsoft-edge"],
      ["Microsoft Edge", "/usr/bin/microsoft-edge-stable"],
    ];
    for (const [name, candidate] of entries) out.push({ name, path: candidate, managed: false });
  }
  const managed = playwrightChromium();
  if (managed) out.push(managed);
  return out;
}

/** Locate the Chromium-based browser used by Browser (Gemini web) mode. */
export function locateBrowser(custom?: string): BrowserCandidate | null {
  for (const candidate of browserCandidates(custom)) {
    if (isExecutableFile(candidate.path)) return candidate;
  }
  return null;
}

function findBrowserExecutable(custom?: string): string | null {
  return locateBrowser(custom)?.path ?? null;
}

/** Public browser discovery status for the Settings UI. */
export function browserStatus(custom?: string): { available: boolean; name?: string; path?: string; managed?: boolean } {
  const located = locateBrowser(custom);
  return located
    ? { available: true, name: located.name, path: located.path, managed: located.managed }
    : { available: false };
}

let running: RunningBrowser | null = null;
let launchPromise: Promise<RunningBrowser> | null = null;

async function waitForDebugPort(port: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return;
    } catch {
      // not ready yet
    }
    await sleep(200);
  }
  throw new Error("The browser DevTools endpoint is unavailable. The browser did not start in time.");
}

async function launchBrowser(executable: string, profileDir: string, background: boolean): Promise<RunningBrowser> {
  const port = await freePort();
  fs.mkdirSync(profileDir, { recursive: true });
  const args = [
    `--remote-debugging-port=${port}`,
    "--remote-allow-origins=*",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1280,960",
    ...(background ? ["--window-position=-2400,-2400"] : []),
    "about:blank",
  ];
  const proc = spawn(executable, args, { stdio: "ignore", windowsHide: false });
  const entry: RunningBrowser = { proc, port, profileDir, executable, background };
  proc.once("exit", () => {
    if (running?.proc === proc) running = null;
  });
  try {
    await waitForDebugPort(port);
  } catch (err) {
    try {
      proc.kill();
    } catch {
      // ignore
    }
    throw err;
  }
  return entry;
}

async function ensureBrowser(settings: BrowserSettings): Promise<RunningBrowser> {
  const executable = findBrowserExecutable(settings.executablePath);
  if (!executable) {
    throw new Error(
      "No Chromium-based browser was found. Install Google Chrome or Chromium, or set a custom executable in Settings.",
    );
  }
  const background = Boolean(settings.background);
  if (running && running.proc.exitCode === null && running.executable === executable && running.background === background) {
    return running;
  }
  if (running && running.proc.exitCode === null) {
    try {
      running.proc.kill();
    } catch {
      // ignore
    }
    running = null;
  }
  if (launchPromise) return launchPromise;
  const profileDir = path.join(DATA_DIR, "browser-profile");
  launchPromise = launchBrowser(executable, profileDir, background)
    .then((entry) => {
      running = entry;
      return entry;
    })
    .finally(() => {
      launchPromise = null;
    });
  return launchPromise;
}

async function pageWsUrl(port: number): Promise<string> {
  const listRes = await fetch(`http://127.0.0.1:${port}/json/list`);
  const targets = (await listRes.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
  let page = targets.find((target) => target.type === "page" && target.webSocketDebuggerUrl);
  if (!page) {
    const created = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
    page = (await created.json()) as { type?: string; webSocketDebuggerUrl?: string };
  }
  if (!page?.webSocketDebuggerUrl) throw new Error("Could not find a browser page to automate.");
  return page.webSocketDebuggerUrl;
}

async function connectPage(port: number): Promise<CDPConnection> {
  const wsUrl = await pageWsUrl(port);
  return CDPConnection.connect(wsUrl);
}

/* ------------------------------------------------------------------ */
/* Site automation                                                     */
/* ------------------------------------------------------------------ */

function validateChatUrl(raw?: string): string {
  let value = (raw || "").trim() || DEFAULT_BROWSER_CHAT_URL;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The chat URL is not valid.");
  }
  const host = url.hostname.toLowerCase();
  if (!(host === "gemini.google.com" || host.endsWith(".gemini.google.com"))) {
    throw new Error("Automatic browser mode supports gemini.google.com. For another chat site, use an API provider.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("The chat URL is not valid.");
  }
  if (url.protocol === "http:") url.protocol = "https:";
  return url.toString();
}

async function waitForReady(conn: CDPConnection, timeoutMs: number): Promise<BrowserState> {
  const deadline = Date.now() + timeoutMs;
  let last: BrowserState = {};
  let lastDismiss = 0;
  while (Date.now() < deadline) {
    const state = await evaluate<BrowserState>(conn, STATE_SCRIPT).catch(() => last);
    last = state;
    if (state.signedOut) {
      throw new Error("Gemini is not signed in. Click “Open to sign in”, complete Google sign-in once, then try again.");
    }
    if (state.welcome && Date.now() - lastDismiss > 1500) {
      lastDismiss = Date.now();
      await evaluate(conn, DISMISS_SCRIPT).catch(() => undefined);
    }
    const blocked = Boolean(state.consent) || Boolean(state.confirmNewChat);
    if (state.editor && !blocked) return state;
    await sleep(700);
  }
  throw new Error(
    `Gemini did not expose a chat editor (url: ${last.url ?? "unknown"}, title: ${last.title ?? ""}).`,
  );
}

async function insertPrompt(conn: CDPConnection, prompt: string): Promise<void> {
  await conn.send("Input.insertText", { text: prompt });
  await sleep(450);
  const inserted = await evaluate<string>(conn, script("return iaEditorText();")).catch(() => "");
  if (inserted.trim()) return;
  const literal = JSON.stringify(prompt);
  const fallback = script(`
    const editor = iaEditor();
    if (!editor) return false;
    editor.focus();
    if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
      editor.value = ${literal};
    } else {
      editor.innerText = ${literal};
    }
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ${literal} }));
    return true;
  `);
  const ok = await evaluate<boolean>(conn, fallback).catch(() => false);
  if (!ok) throw new Error("The Gemini editor did not accept the prompt.");
}

async function pressReturn(conn: CDPConnection): Promise<void> {
  const base = {
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
  };
  await conn.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    ...base,
    text: "\r",
    unmodifiedText: "\r",
  });
  await conn.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

async function clickPoint(conn: CDPConnection, x: number, y: number): Promise<void> {
  await conn.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await conn.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function submitPrompt(conn: CDPConnection, prompt: string): Promise<void> {
  await evaluate(conn, DISMISS_SCRIPT).catch(() => undefined);
  await sleep(250);
  let clicked = false;
  const point = await evaluate<{ found?: boolean; x?: number; y?: number }>(conn, SEND_BUTTON_POINT_SCRIPT).catch(
    (): { found?: boolean; x?: number; y?: number } => ({ found: false }),
  );
  if (point.found && typeof point.x === "number" && typeof point.y === "number") {
    try {
      await clickPoint(conn, point.x, point.y);
      clicked = true;
    } catch {
      // fall back below
    }
  }
  if (!clicked) {
    clicked = await evaluate<boolean>(conn, SEND_BUTTON_SCRIPT).catch(() => false);
    if (!clicked) await pressReturn(conn);
  }
  await sleep(1200);
  const state = await evaluate<BrowserState>(conn, STATE_SCRIPT).catch((): BrowserState => ({}));
  const editorText = (state.editorText ?? "").trim();
  if (!state.generating && editorText) {
    const prefix = prompt.slice(0, Math.min(40, prompt.length)).trim();
    const stillThere = !prefix || editorText.includes(prefix);
    if (!clicked || stillThere) {
      await evaluate(conn, DISMISS_SCRIPT).catch(() => undefined);
      await evaluate(conn, FOCUS_EDITOR_END_SCRIPT).catch(() => undefined);
      await sleep(250);
      await pressReturn(conn);
      await sleep(1500);
    }
  }
}

async function waitForAnswer(conn: CDPConnection, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  const started = Date.now();
  const deadline = started + timeoutMs;
  let lastText = "";
  let stableCount = 0;
  let didRetrySend = false;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("Request cancelled.");
    const state = await evaluate<BrowserState>(conn, STATE_SCRIPT).catch((): BrowserState => ({}));
    if (state.signedOut) {
      throw new Error("Gemini is not signed in. Click “Open to sign in” and complete Google sign-in once.");
    }
    const text = (state.responseText ?? "").trim();
    const generating = Boolean(state.generating);
    if (text && text !== lastText) {
      lastText = text;
      stableCount = 0;
    } else if (text) {
      stableCount += 1;
    }
    if (text && !generating && stableCount >= 2) return text;
    if (!text && !didRetrySend && Date.now() - started > 5000) {
      didRetrySend = true;
      await evaluate(conn, SEND_BUTTON_SCRIPT).catch(() => undefined);
      await sleep(300);
      await pressReturn(conn).catch(() => undefined);
    }
    await sleep(700);
  }
  if (lastText) return lastText;
  throw new Error("Gemini did not finish an answer in time. The prompt remains in the browser.");
}

async function performAsk(prompt: string, settings: BrowserSettings, signal?: AbortSignal): Promise<string> {
  const url = validateChatUrl(settings.chatUrl);
  const browser = await ensureBrowser(settings);
  const conn = await connectPage(browser.port);
  try {
    await conn.send("Page.navigate", { url });
    const ready = await waitForReady(conn, 45_000);
    const conversationCount = Number(ready.conversation ?? 0);
    if (conversationCount > 0) {
      const created = await evaluate<boolean>(conn, NEW_CHAT_SCRIPT).catch(() => false);
      if (created) {
        await sleep(700);
        await evaluate(conn, DISMISS_SCRIPT).catch(() => undefined);
        await sleep(500);
        await waitForReady(conn, 15_000).catch(() => undefined);
      }
    }
    await evaluate(conn, DISMISS_SCRIPT).catch(() => undefined);
    await sleep(300);
    const focused = await evaluate<boolean>(conn, FOCUS_EDITOR_SCRIPT).catch(() => false);
    if (!focused) throw new Error("The Gemini editor disappeared before typing.");
    await insertPrompt(conn, prompt);
    await submitPrompt(conn, prompt);
    return await waitForAnswer(conn, 240_000, signal);
  } finally {
    conn.close();
  }
}

let queue: Promise<unknown> = Promise.resolve();

/** Run one prompt in Gemini web, serialized with other browser requests. */
export function runBrowserPrompt(prompt: string, settings: BrowserSettings, signal?: AbortSignal): Promise<string> {
  if (!settings.automation) {
    return Promise.reject(
      new Error("Browser automation is disabled. Enable “Automate Gemini web” in Settings or use an API provider."),
    );
  }
  const run = queue.then(() => performAsk(prompt, settings, signal));
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Probe Gemini web: launch browser, navigate, report sign-in/editor state. */
export async function probeBrowser(
  settings: BrowserSettings,
): Promise<{ ok: boolean; reply?: string; error?: string }> {
  try {
    const url = validateChatUrl(settings.chatUrl);
    const browser = await ensureBrowser(settings);
    const conn = await connectPage(browser.port);
    try {
      await conn.send("Page.navigate", { url });
      const deadline = Date.now() + 30_000;
      let state: BrowserState = {};
      let lastDismiss = 0;
      while (Date.now() < deadline) {
        state = await evaluate<BrowserState>(conn, STATE_SCRIPT).catch(() => state);
        if (state.welcome && Date.now() - lastDismiss > 1500) {
          lastDismiss = Date.now();
          await evaluate(conn, DISMISS_SCRIPT).catch(() => undefined);
        }
        if (state.editor || state.signedOut) break;
        await sleep(700);
      }
      if (state.editor && state.accountSignedIn) {
        return { ok: true, reply: "Ready. Gemini is signed in and the chat editor was found." };
      }
      if (state.editor) {
        return {
          ok: true,
          reply: "Gemini is open in anonymous mode. Sign in once with “Open to sign in” for reliable answers.",
        };
      }
      if (state.signedOut) {
        return { ok: false, error: "Chrome opened Gemini, but Google sign-in is required. Click “Open to sign in” once." };
      }
      return {
        ok: false,
        error: "Chrome opened, but the Gemini chat editor was not detected. The page may still be loading or Google changed the UI.",
      };
    } finally {
      conn.close();
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Open the dedicated browser visibly so the user can sign in to Google once. */
export async function openBrowserForSignIn(settings: BrowserSettings): Promise<string> {
  const url = validateChatUrl(settings.chatUrl);
  const browser = await ensureBrowser({ ...settings, background: false });
  const conn = await connectPage(browser.port);
  try {
    await conn.send("Page.navigate", { url });
    await sleep(1000);
    await evaluate(conn, DISMISS_SCRIPT).catch(() => undefined);
    await evaluate(conn, SIGN_IN_SCRIPT).catch(() => undefined);
    await sleep(600);
    return "Chromium opened. Sign in to Google once; this dedicated profile is reused for automation.";
  } finally {
    conn.close();
  }
}

/* ------------------------------------------------------------------ */
/* Managed Chromium install (Playwright, same as Interview Assistant)  */
/* ------------------------------------------------------------------ */

const PLAYWRIGHT_DEFAULT_VERSION = "1.55.0";

function npxCandidates(): string[] {
  const home = os.homedir();
  const isWindows = process.platform === "win32";
  const names = isWindows ? ["npx.cmd", "npx.exe"] : ["npx"];
  const out: string[] = [];
  const pathEntries = (process.env["PATH"] ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of pathEntries) {
    for (const name of names) out.push(path.join(dir, name));
  }
  if (isWindows) {
    const roots = [process.env["ProgramFiles"], process.env["ProgramFiles(x86)"], process.env["APPDATA"]].filter(
      (root): root is string => Boolean(root),
    );
    for (const root of roots) {
      out.push(path.join(root, "nodejs", "npx.cmd"));
      out.push(path.join(root, "npm", "npx.cmd"));
    }
  } else {
    out.push(
      "/opt/homebrew/bin/npx",
      "/usr/local/bin/npx",
      "/usr/bin/npx",
      path.join(home, ".volta", "bin", "npx"),
      path.join(home, ".asdf", "shims", "npx"),
      path.join(home, ".local", "bin", "npx"),
      path.join(home, "bin", "npx"),
    );
    for (const root of [
      path.join(home, ".nvm", "versions", "node"),
      path.join(home, ".local", "share", "fnm", "node-versions"),
      path.join(home, "Library", "Application Support", "fnm", "node-versions"),
    ]) {
      try {
        const versions = fs.readdirSync(root).sort().reverse();
        for (const version of versions) {
          out.push(path.join(root, version, "bin", "npx"));
          out.push(path.join(root, version, "installation", "bin", "npx"));
        }
      } catch {
        // no node versions in this root
      }
    }
  }
  return out;
}

function findNpx(): string | null {
  for (const candidate of npxCandidates()) {
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

function tailText(text: string, limit = 1800): string {
  const joined = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
  return joined.length > limit ? `…${joined.slice(-limit)}` : joined;
}

interface InstallProcessResult {
  code: number | null;
  output: string;
  timedOut: boolean;
}

function runInstallProcess(executable: string, args: string[], timeoutMs: number): Promise<InstallProcessResult> {
  return new Promise((resolve) => {
    const env = { ...process.env };
    const extraPath = [
      path.dirname(executable),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ];
    env["PATH"] = [...extraPath, env["PATH"] ?? ""].filter(Boolean).join(path.delimiter);
    const isWindows = process.platform === "win32";
    const command = isWindows ? process.env["ComSpec"] || "cmd.exe" : executable;
    const commandArgs = isWindows
      ? ["/d", "/s", "/c", `"${executable}" ${args.map((arg) => `"${arg}"`).join(" ")}`]
      : args;
    const proc = spawn(command, commandArgs, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: isWindows,
    });
    let output = "";
    const collect = (chunk: Buffer | string) => {
      output += chunk.toString();
      if (output.length > 60_000) output = output.slice(-40_000);
    };
    proc.stdout?.on("data", collect);
    proc.stderr?.on("data", collect);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill();
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          // ignore
        }
      }, 5_000);
    }, timeoutMs);
    proc.once("error", (err) => {
      clearTimeout(timer);
      output += `\n${err.message}`;
      resolve({ code: null, output, timedOut });
    });
    proc.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output, timedOut });
    });
  });
}

let installPromise: Promise<{
  ok: boolean;
  message?: string;
  error?: string;
  logTail?: string;
  status?: { available: boolean; name?: string; path?: string; managed?: boolean };
}> | null = null;

/**
 * Install the Playwright-managed Chromium used by Browser (Gemini web) mode.
 * Mirrors Interview Assistant's ChromiumInstaller: reuses an existing managed
 * build, otherwise runs `npx --yes playwright@<pinned> install chromium`.
 */
export function installChromium(): Promise<{
  ok: boolean;
  message?: string;
  error?: string;
  logTail?: string;
  status?: { available: boolean; name?: string; path?: string; managed?: boolean };
}> {
  if (installPromise) return installPromise;
  installPromise = (async () => {
    const existing = playwrightChromium();
    if (existing) {
      return {
        ok: true,
        message: `Chromium is already installed: ${existing.path}`,
        status: browserStatus(),
      };
    }
    const npx = findNpx();
    if (!npx) {
      return {
        ok: false,
        error: "Node.js/npx was not found. Install Node.js or set a Chromium executable manually.",
        status: browserStatus(),
      };
    }
    const version = process.env["CVPLUS_PLAYWRIGHT_VERSION"]?.trim() || PLAYWRIGHT_DEFAULT_VERSION;
    const result = await runInstallProcess(
      npx,
      ["--yes", `playwright@${version}`, "install", "chromium"],
      900_000,
    );
    const logTail = tailText(result.output);
    const found = playwrightChromium();
    if (result.timedOut) {
      return { ok: false, error: "Chromium installation timed out.", logTail, status: browserStatus() };
    }
    if (result.code === 0 && found) {
      return {
        ok: true,
        message: `Chromium installed: ${found.path}`,
        logTail,
        status: browserStatus(),
      };
    }
    if (result.code === 0 && !found) {
      return {
        ok: false,
        error: "Playwright finished, but the Chromium executable was not found.",
        logTail,
        status: browserStatus(),
      };
    }
    return {
      ok: false,
      error: `Chromium installation failed (npx exited with status ${result.code ?? "unknown"}).`,
      logTail,
      status: browserStatus(),
    };
  })().finally(() => {
    installPromise = null;
  });
  return installPromise;
}
