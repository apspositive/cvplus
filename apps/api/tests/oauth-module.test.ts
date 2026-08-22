import { describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import {
  appleClientSecret,
  makeOAuthCookie,
  parseOAuthCookie,
  validateRedirectTarget,
  type OAuthFlow,
} from "../src/auth/oauth";

describe("appleClientSecret (ES256 JWT)", () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

  it("produces a three-part JWT with the expected claims", () => {
    const jwt = appleClientSecret(
      { clientId: "com.example.app", teamId: "TEAMID123", keyId: "KEYID456", privateKey: key },
      1_700_000_000,
    );
    const [headerB64, payloadB64, sig] = jwt.split(".");
    expect(sig).toBeTruthy();
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    expect(header).toEqual({ alg: "ES256", kid: "KEYID456" });
    expect(payload).toEqual({
      iss: "TEAMID123",
      iat: 1_700_000_000,
      exp: 1_700_003_600,
      aud: "https://appleid.apple.com",
      sub: "com.example.app",
    });
  });

  it("throws for a malformed private key", () => {
    expect(() =>
      appleClientSecret({ clientId: "a", teamId: "t", keyId: "k", privateKey: "not a key" }, 1_700_000_000),
    ).toThrow();
  });
});

describe("signed OAuth flow cookie", () => {
  const flow: OAuthFlow = {
    provider: "google",
    state: "state-123",
    nonce: "nonce-456",
    verifier: "verifier-with-enough-length-0000",
    redirect: "http://localhost:5173/",
  };

  it("round-trips a valid flow", () => {
    const cookie = makeOAuthCookie(flow);
    expect(parseOAuthCookie(cookie)).toEqual(flow);
  });

  it("returns null when missing or malformed", () => {
    expect(parseOAuthCookie(undefined)).toBeNull();
    expect(parseOAuthCookie("garbage")).toBeNull();
    expect(parseOAuthCookie("payload.only")).toBeNull();
  });

  it("rejects a tampered signature", () => {
    const cookie = makeOAuthCookie(flow);
    const [payload] = cookie.split(".");
    // Same payload, different (attacker-chosen) signature.
    expect(parseOAuthCookie(`${payload}.AAAA`)).toBeNull();
  });

  it("rejects an unknown provider inside the payload", () => {
    const [payload] = makeOAuthCookie(flow).split(".");
    const forged = Buffer.from(JSON.stringify({ ...flow, provider: "github" })).toString("base64url");
    expect(parseOAuthCookie(`${forged}.${payload}`)).toBeNull();
  });
});

describe("validateRedirectTarget (open-redirect protection)", () => {
  it("defaults to the frontend origin", () => {
    expect(validateRedirectTarget(undefined, false)).toBe("http://localhost:5173/");
    expect(validateRedirectTarget("/", false)).toBe("http://localhost:5173/");
  });

  it("allows URLs on the frontend origin", () => {
    expect(validateRedirectTarget("http://localhost:5173/projects", false)).toBe("http://localhost:5173/projects");
  });

  it("rejects external http(s) targets", () => {
    expect(() => validateRedirectTarget("https://evil.example/phish", false)).toThrow(/frontend origin/);
  });

  it("rejects custom schemes unless deep links are allowed", () => {
    expect(() => validateRedirectTarget("cvgood://oauth/callback", false)).toThrow(/token=true/);
    expect(validateRedirectTarget("cvgood://oauth/callback", true)).toBe("cvgood://oauth/callback");
  });
});
