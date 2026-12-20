/**
 * Type declarations for the plain-ESM desktop license module so the API
 * test suite (TypeScript) can import `../../desktop/license.mjs`.
 */

export const PRODUCT_SLUG: string;
export const DEV_PUBLIC_KEY_BASE64: string;
export const DEFAULT_LICENSE_SERVER: string;
export const APP_VERSION: string;

export interface LicenseInfo {
  keyHint?: string;
  productName?: string;
  planName?: string;
  planCode?: string;
  expiresAt?: number | null;
}

export interface LicenseSnapshot {
  status: "checking" | "unlicensed" | "activating" | "licensed" | "blocked";
  isLicensed: boolean;
  reason: string | null;
  license: LicenseInfo | null;
  serverUrl: string;
  productSlug: string;
  appVersion: string;
  deviceIdHint: string;
  storedKeyPresent: boolean;
  keyPersisted: boolean;
  purchaseUrl: string;
  portalUrl: string;
}

export interface LicenseStorage {
  get(name: string): string | null;
  set(name: string, value: string): void;
  remove(name: string): void;
  path?: string;
}

export interface LicenseManagerOptions {
  serverUrl?: string;
  productSlug?: string;
  publicKeyBase64?: string;
  appVersion?: string;
  fetch?: typeof fetch;
  now?: () => number;
  storage?: LicenseStorage;
  storageDir?: string;
  deviceName?: string;
  deviceId?: string;
  onChange?: (snapshot: LicenseSnapshot) => void;
  heartbeatIntervalMs?: number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  initialStatus?: LicenseSnapshot["status"];
  initialInfo?: LicenseInfo | null;
  keyPersisted?: boolean;
}

export class LicenseManager {
  constructor(options?: LicenseManagerOptions);
  snapshot(): LicenseSnapshot;
  bootstrap(): Promise<LicenseSnapshot>;
  retry(): Promise<LicenseSnapshot>;
  activate(input: string, opts?: { persist?: boolean }): Promise<LicenseSnapshot>;
  deactivate(opts?: { clearStoredKey?: boolean }): Promise<LicenseSnapshot>;
  heartbeatNow(): Promise<boolean>;
  shutdown(): void;
}

export function normalizedKey(input: string): string | null;
export function verifyLeaseToken(
  token: string,
  opts: { expectedProduct?: string; expectedDeviceId?: string; publicKeyBase64?: string; nowSeconds: number },
): Record<string, unknown>;
export function insecureServerProblem(rawUrl: string): string | null;
export function friendlyActivationError(statusCode: number, body: unknown): string;
export function friendlyHeartbeatError(statusCode: number, body: unknown): string;
export function friendlyVerificationError(err: unknown): string;
export function isProtectedSafeStorage(safeStorage: unknown, platform?: string): boolean;
export function createFileStorage(
  dir: string | undefined,
  opts?: { encrypt?: (v: string) => string; decrypt?: (v: string) => string; allowPlaintext?: boolean },
): LicenseStorage;
