/**
 * OAuth / OIDC social sign-in (Google, Microsoft/Entra, Apple).
 *
 * Uses `openid-client` for discovery, id_token validation (JWKS) and the
 * authorization-code exchange, so the flow is standard OIDC everywhere.
 *
 * Design rules (keep them stable — tests depend on them):
 *
 * - a provider is *configured* only when its client id AND secret are set in
 *   the environment; the login UI and `/auth/oauth/providers` reflect that
 * - the web flow uses authorization code + PKCE + state + nonce; the
 *   PKCE/state/nonce values are stored in a short-lived signed httpOnly
 *   cookie (`cvgood_oauth`), so no server-side session store is needed
 * - the callback *always* redirects the browser to the frontend (never leaks
 *   provider errors as raw HTML), and only to a validated target
 * - a mobile/native flow can exchange the code itself via
 *   `POST /auth/oauth/:provider/token` (PKCE verifier supplied by the app)
 * - adding a provider = adding one entry to `PROVIDERS` (see docs/oauth.md)
 */

import { createHmac, createSign, timingSafeEqual } from "node:crypto";
import { generators, Issuer, type Client, type ClientMetadata, type TokenSet } from "openid-client";
import { COOKIE_SECURE, JWT_SECRET } from "../config";
import {
  OAUTH_APPLE_CLIENT_ID,
  OAUTH_APPLE_KEY_ID,
  OAUTH_APPLE_PRIVATE_KEY,
  OAUTH_APPLE_TEAM_ID,
  OAUTH_BASE_URL,
  OAUTH_FRONTEND_URL,
  OAUTH_GOOGLE_CLIENT_ID,
  OAUTH_GOOGLE_CLIENT_SECRET,
  OAUTH_MICROSOFT_CLIENT_ID,
  OAUTH_MICROSOFT_CLIENT_SECRET,
  OAUTH_MICROSOFT_TENANT,
} from "../config";
import { HttpError } from "../utils/errors";

export type OAuthProvider = "google" | "microsoft" | "apple";
export const OAUTH_PROVIDERS: OAuthProvider[] = ["google", "microsoft", "apple"];

export interface OAuthProfile {
  provider: OAuthProvider;
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export interface OAuthProviderInfo {
  id: OAuthProvider;
  label: string;
  /** False when the provider is not configured in the environment. */
  configured: boolean;
}

/** Payload carried by the signed `cvgood_oauth` cookie between start/callback. */
export interface OAuthFlow {
  provider: OAuthProvider;
  state: string;
  nonce: string;
  verifier: string;
  /** Where to send the browser after login (validated at start time). */
  redirect: string;
}

const OAUTH_COOKIE = "cvgood_oauth";
const OAUTH_COOKIE_MAX_AGE_MS = 10 * 60 * 1000; // the whole flow must finish in 10 min

/** Normalize the various `email_verified` shapes (boolean / "true" / "false"). */
function toVerified(value: unknown): boolean {
  return value === true || value === "true" || value === "True" || value === "1";
}

function stringOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

interface ProviderConfig {
  id: OAuthProvider;
  label: string;
  issuerUrl: string;
  /** Scope string sent on the authorization request. */
  scope: string;
  /** Build the openid-client metadata for this provider's client. */
  clientMetadata(clientId: string, clientSecret: string): Record<string, unknown>;
  /** Map validated id_token claims to our normalized profile. */
  claimsToProfile(claims: Record<string, unknown>): Omit<OAuthProfile, "provider">;
}

const PROVIDERS: Record<OAuthProvider, ProviderConfig> = {
  google: {
    id: "google",
    label: "Google",
    issuerUrl: "https://accounts.google.com",
    scope: "openid profile email",
    clientMetadata: (clientId, clientSecret) => ({
      client_id: clientId,
      client_secret: clientSecret,
      token_endpoint_auth_method: "client_secret_post",
    }),
    claimsToProfile: (c) => ({
      sub: stringOf(c.sub),
      email: stringOf(c.email).toLowerCase(),
      emailVerified: toVerified(c.email_verified),
      name: stringOf(c.name),
    }),
  },
  microsoft: {
    id: "microsoft",
    label: "Microsoft",
    issuerUrl: `https://login.microsoftonline.com/${OAUTH_MICROSOFT_TENANT}/v2.0`,
    scope: "openid profile email",
    clientMetadata: (clientId, clientSecret) => ({
      client_id: clientId,
      client_secret: clientSecret,
      token_endpoint_auth_method: "client_secret_post",
    }),
    // v2 tokens use `sub` (or `oid` for some account types) and may report the
    // email via `preferred_username` when no explicit `email` claim is present.
    claimsToProfile: (c) => ({
      sub: stringOf(c.sub) || stringOf(c.oid),
      email: stringOf(c.email).toLowerCase() || stringOf(c.preferred_username).toLowerCase(),
      emailVerified: toVerified(c.email_verified),
      name: stringOf(c.name),
    }),
  },
  apple: {
    id: "apple",
    label: "Apple",
    issuerUrl: "https://appleid.apple.com",
    scope: "name email",
    clientMetadata: (clientId, _clientSecret) => ({
      client_id: clientId,
      // Apple's client_secret is a short-lived ES256 JWT minted per request
      // (see appleClientSecret()); openid-client sends it as a form param.
      token_endpoint_auth_method: "client_secret_post",
    }),
    claimsToProfile: (c) => ({
      sub: stringOf(c.sub),
      email: stringOf(c.email).toLowerCase(),
      emailVerified: toVerified(c.email_verified),
      name: stringOf(c.name),
    }),
  },
};

/* ------------------------------------------------------------------ */
/* Apple client secret (ES256 JWT signed with the .p8 private key)      */
/* ------------------------------------------------------------------ */

function b64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/**
 * Mint Apple's `client_secret`: a JWT with iss=teamId, sub=clientId,
 * aud=https://appleid.apple.com, exp=now+1h, signed ES256 with the .p8 key.
 * Exportable for tests.
 */
export function appleClientSecret(
  opts: { clientId: string; teamId: string; keyId: string; privateKey: string },
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const header = { alg: "ES256", kid: opts.keyId };
  const payload = {
    iss: opts.teamId,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
    aud: "https://appleid.apple.com",
    sub: opts.clientId,
  };
  const signingInput = `${b64urlJson(header)}.${b64urlJson(payload)}`;
  const signer = createSign("sha256");
  signer.update(signingInput);
  signer.end();
  const sig = signer.sign(opts.privateKey, "base64url");
  return `${signingInput}.${sig}`;
}

/* ------------------------------------------------------------------ */
/* Configuration helpers                                               */
/* ------------------------------------------------------------------ */

interface ProviderCredentials {
  clientId: string;
  clientSecret: string;
}

function credentialsFor(provider: OAuthProvider): ProviderCredentials {
  switch (provider) {
    case "google":
      return { clientId: OAUTH_GOOGLE_CLIENT_ID, clientSecret: OAUTH_GOOGLE_CLIENT_SECRET };
    case "microsoft":
      return { clientId: OAUTH_MICROSOFT_CLIENT_ID, clientSecret: OAUTH_MICROSOFT_CLIENT_SECRET };
    case "apple":
      return { clientId: OAUTH_APPLE_CLIENT_ID, clientSecret: "" };
  }
}

/** A provider is usable when it has a client id AND a usable secret. */
export function isProviderConfigured(provider: OAuthProvider): boolean {
  const { clientId, clientSecret } = credentialsFor(provider);
  if (!clientId) return false;
  if (provider === "apple") {
    return Boolean(OAUTH_APPLE_TEAM_ID && OAUTH_APPLE_KEY_ID && OAUTH_APPLE_PRIVATE_KEY);
  }
  return Boolean(clientSecret);
}

export function listOAuthProviders(): OAuthProviderInfo[] {
  return OAUTH_PROVIDERS.map((id) => ({ id, label: PROVIDERS[id].label, configured: isProviderConfigured(id) }));
}

export function parseProvider(raw: string): OAuthProvider {
  if (OAUTH_PROVIDERS.includes(raw as OAuthProvider)) return raw as OAuthProvider;
  throw new HttpError(404, `Unknown OAuth provider: ${raw}`);
}

function requireConfigured(provider: OAuthProvider): void {
  if (!isProviderConfigured(provider)) {
    throw new HttpError(
      400,
      `Sign-in with ${PROVIDERS[provider].label} is not configured on this server. ` +
        "Set the OAUTH_* environment variables (see docs/oauth.md) and restart the API.",
    );
  }
}

/* ------------------------------------------------------------------ */
/* Discovery + client                                                  */
/* ------------------------------------------------------------------ */

const discovered = new Map<string, Promise<Issuer<Client>>>();

/** Discover the issuer metadata once per provider (cached forever). */
function discover(provider: OAuthProvider): Promise<Issuer<Client>> {
  let cached = discovered.get(provider);
  if (!cached) {
    cached = Issuer.discover(PROVIDERS[provider].issuerUrl);
    discovered.set(provider, cached);
  }
  return cached;
}

function privateKeyForApple(): string {
  const key = OAUTH_APPLE_PRIVATE_KEY.trim();
  // Accept either raw PEM or base64-encoded PEM.
  if (key.includes("-----BEGIN")) return key;
  try {
    return Buffer.from(key, "base64").toString("utf8");
  } catch {
    throw new HttpError(500, "OAUTH_APPLE_PRIVATE_KEY is not valid PEM or base64 PEM");
  }
}

/** Build the OIDC client for a provider (fresh per call — Apple's secret rotates hourly). */
async function getClient(provider: OAuthProvider): Promise<Client> {
  requireConfigured(provider);
  const { clientId } = credentialsFor(provider);
  const issuer = await discover(provider);
  let metadata: Record<string, unknown>;
  if (provider === "apple") {
    metadata = {
      ...PROVIDERS.apple.clientMetadata(clientId, ""),
      client_secret: appleClientSecret({
        clientId,
        teamId: OAUTH_APPLE_TEAM_ID,
        keyId: OAUTH_APPLE_KEY_ID,
        privateKey: privateKeyForApple(),
      }),
    };
  } else {
    metadata = PROVIDERS[provider].clientMetadata(clientId, credentialsFor(provider).clientSecret);
  }
  return new issuer.Client(metadata as ClientMetadata);
}

/* ------------------------------------------------------------------ */
/* Authorization + token exchange                                      */
/* ------------------------------------------------------------------ */

export function callbackUrl(provider: OAuthProvider): string {
  // The callback path lives on the API; `OAUTH_BASE_URL` is the API origin.
  return `${OAUTH_BASE_URL}/api/auth/oauth/${provider}/callback`;
}

export function newCodeVerifier(): string {
  return generators.codeVerifier();
}

export function codeChallenge(verifier: string): string {
  return generators.codeChallenge(verifier);
}

export function newState(): string {
  return generators.state();
}

export function newNonce(): string {
  return generators.nonce();
}

/** Build the provider authorization URL (authorization code + PKCE + state + nonce). */
export async function buildAuthUrl(
  provider: OAuthProvider,
  input: { redirectUri: string; state: string; nonce: string; codeChallenge: string },
): Promise<string> {
  const client = await getClient(provider);
  const config = PROVIDERS[provider];
  return client.authorizationUrl({
    scope: config.scope,
    redirect_uri: input.redirectUri,
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
  });
}

export interface TokenExchangeInput {
  code: string;
  redirectUri: string;
  codeVerifier: string;
  state?: string;
  nonce?: string;
}

/**
 * Exchange an authorization code for a validated profile.
 *
 * `client.callback` validates the id_token signature (via discovery JWKS) and,
 * when provided, the `state`, `nonce` and PKCE `code_verifier`.
 */
export async function exchangeCode(provider: OAuthProvider, input: TokenExchangeInput): Promise<OAuthProfile> {
  const client = await getClient(provider);
  const params = { code: input.code, ...(input.state ? { state: input.state } : {}) };
  const checks: Record<string, string> = { code_verifier: input.codeVerifier };
  if (input.state) checks["state"] = input.state;
  if (input.nonce) checks["nonce"] = input.nonce;
  let tokenSet: TokenSet;
  try {
    tokenSet = await client.callback(input.redirectUri, params, checks);
  } catch (err) {
    throw new HttpError(401, `OAuth ${PROVIDERS[provider].label} exchange failed: ${(err as Error)?.message ?? String(err)}`);
  }
  const claims = tokenSet.claims() as Record<string, unknown>;
  const profile = { provider, ...PROVIDERS[provider].claimsToProfile(claims) };
  if (!profile.email || !profile.sub) {
    throw new HttpError(401, `OAuth ${PROVIDERS[provider].label} did not return the required identity claims`);
  }
  return profile;
}

/* ------------------------------------------------------------------ */
/* Signed flow cookie (state + nonce + verifier live client-side)       */
/* ------------------------------------------------------------------ */

function signOAuthPayload(payload: string): string {
  return createHmac("sha256", JWT_SECRET).update(payload).digest("base64url");
}

/** Serialize the OAuth flow into the signed cookie value. */
export function makeOAuthCookie(flow: OAuthFlow): string {
  const payload = Buffer.from(JSON.stringify(flow)).toString("base64url");
  return `${payload}.${signOAuthPayload(payload)}`;
}

/** Parse + verify the signed flow cookie; null when missing/tampered/unknown. */
export function parseOAuthCookie(raw: string | undefined): OAuthFlow | null {
  if (!raw) return null;
  const [payload, sig] = raw.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(signOAuthPayload(payload), "base64url");
  let provided: Buffer;
  try {
    provided = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<OAuthFlow>;
    if (
      OAUTH_PROVIDERS.includes(data.provider as OAuthProvider) &&
      typeof data.state === "string" &&
      typeof data.nonce === "string" &&
      typeof data.verifier === "string" &&
      typeof data.redirect === "string"
    ) {
      return data as OAuthFlow;
    }
  } catch {
    // malformed payload
  }
  return null;
}

export function oauthCookieOptions(): Record<string, unknown> {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: COOKIE_SECURE,
    maxAge: OAUTH_COOKIE_MAX_AGE_MS,
    path: "/api/auth/oauth",
  };
}

/** Options for clearing the flow cookie (no maxAge — express 5 deprecates it). */
export function oauthCookieClearOptions(): Record<string, unknown> {
  const { maxAge: _maxAge, ...rest } = oauthCookieOptions();
  return rest;
}

export { OAUTH_COOKIE, OAUTH_COOKIE_MAX_AGE_MS };

/* ------------------------------------------------------------------ */
/* Redirect target validation (open-redirect protection)               */
/* ------------------------------------------------------------------ */

/**
 * Validate the `?redirect=` target the browser should be sent to after login.
 * Allowed: any URL on the frontend origin, or — only when `allowDeepLink`
 * (mobile `token=true` flows) — a custom-scheme URL such as `cvgood://oauth`.
 */
export function validateRedirectTarget(raw: string | undefined, allowDeepLink: boolean): string {
  if (!raw || raw === "/") return `${OAUTH_FRONTEND_URL}/`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "Invalid redirect target");
  }
  if (url.protocol === "http:" || url.protocol === "https:") {
    if (url.origin !== new URL(OAUTH_FRONTEND_URL).origin) {
      throw new HttpError(400, "Redirect target must be on the frontend origin");
    }
    return url.toString();
  }
  if (allowDeepLink && url.protocol.endsWith(":")) {
    return url.toString();
  }
  throw new HttpError(400, "Custom redirect schemes are only allowed with token=true");
}
