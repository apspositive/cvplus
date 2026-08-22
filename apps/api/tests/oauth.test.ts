import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { OAuthProvider } from "../src/auth/oauth";
import { setupApi } from "./helpers";

// Keep the real cookie/validation/parse helpers; replace only the parts that
// would hit the network (discovery, token exchange) or depend on the env.
// NOTE: do not `import` this module at the top of the file — that would load
// `config.ts` before setupApi() sets DATA_DIR and cache the wrong defaults.
vi.mock("../src/auth/oauth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/auth/oauth")>();
  return {
    ...actual,
    isProviderConfigured: vi.fn(),
    listOAuthProviders: vi.fn(),
    buildAuthUrl: vi.fn(),
    exchangeCode: vi.fn(),
  };
});

type OAuthModule = typeof import("../src/auth/oauth");

function mockProvider(oauth: OAuthModule, provider: OAuthProvider, configured: boolean) {
  vi.mocked(oauth.isProviderConfigured).mockImplementation((p) => (p === provider ? configured : false));
}

describe("OAuth routes", () => {
  let app: Express;
  let oauth: OAuthModule;

  beforeAll(async () => {
    ({ app } = await setupApi());
    // Dynamic import AFTER setupApi so config.ts reads the test DATA_DIR.
    oauth = await import("../src/auth/oauth");
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.mocked(oauth.isProviderConfigured).mockReset();
  });

  it("reports which providers the server is configured for", async () => {
    vi.mocked(oauth.listOAuthProviders).mockReturnValue([
      { id: "google", label: "Google", configured: true },
      { id: "microsoft", label: "Microsoft", configured: false },
      { id: "apple", label: "Apple", configured: false },
    ]);
    const res = await request(app).get("/api/auth/oauth/providers").expect(200);
    expect(res.body.providers).toHaveLength(3);
    expect(res.body.providers[0]).toMatchObject({ id: "google", configured: true });
  });

  it("rejects unknown providers", async () => {
    await request(app).get("/api/auth/oauth/github/start").expect(404);
  });

  it("explains when a provider is not configured", async () => {
    mockProvider(oauth, "google", false);
    const res = await request(app).get("/api/auth/oauth/google/start").expect(400);
    expect(res.body.error).toMatch(/not configured/);
  });

  it("starts a sign-in: 302 to the provider with a signed flow cookie", async () => {
    mockProvider(oauth, "google", true);
    vi.mocked(oauth.buildAuthUrl).mockResolvedValue(
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=test&state=s&nonce=n&code_challenge=c",
    );
    const res = await request(app).get("/api/auth/oauth/google/start").expect(302);
    expect(res.headers.location).toContain("accounts.google.com");
    expect(res.headers.location).toContain("code_challenge");
    const cookies = (res.headers["set-cookie"] as unknown as string[]) ?? [];
    const flowCookie = cookies.find((c) => c.startsWith("cvgood_oauth="));
    expect(flowCookie).toBeTruthy();
    expect(flowCookie).toContain("HttpOnly");
    expect(oauth.buildAuthUrl).toHaveBeenCalledWith(
      "google",
      expect.objectContaining({ redirectUri: expect.stringContaining("/api/auth/oauth/google/callback") }),
    );
  });

  it("rejects redirect targets outside the frontend origin", async () => {
    mockProvider(oauth, "google", true);
    await request(app).get("/api/auth/oauth/google/start?redirect=https://evil.example").expect(400);
  });

  it("bounces back to the frontend when the flow cookie is missing", async () => {
    await request(app).get("/api/auth/oauth/google/callback?code=x&state=y").expect(302).expect((res) => {
      expect(res.headers.location).toContain("oauth=error");
    });
  });

  it("completes a sign-in: creates the user, sets the session, redirects home", async () => {
    mockProvider(oauth, "google", true);
    vi.mocked(oauth.buildAuthUrl).mockResolvedValue("https://accounts.google.com/o/oauth2/v2/auth?code_challenge=c");
    vi.mocked(oauth.exchangeCode).mockResolvedValue({
      provider: "google",
      sub: "google-sub-1",
      email: "oauth.user@example.com",
      emailVerified: true,
      name: "OAuth User",
    });

    // 1. start -> capture the flow cookie (the state lives inside it).
    const start = await request(app).get("/api/auth/oauth/google/start").expect(302);
    const flowCookie = (start.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("cvgood_oauth="))!.split(";")[0];
    const flow = oauth.parseOAuthCookie(flowCookie.split("=")[1])!;

    // 2. callback with the right state -> success.
    const cb = await request(app)
      .get(`/api/auth/oauth/google/callback?code=the-code&state=${flow.state}`)
      .set("Cookie", flowCookie)
      .expect(302);
    expect(cb.headers.location).toContain("oauth=ok");
    const sessionCookie = (cb.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("cvgood_session="));
    expect(sessionCookie).toBeTruthy();

    // 3. The new user can use the session immediately.
    const me = await request(app).get("/api/auth/me").set("Cookie", sessionCookie!.split(";")[0]).expect(200);
    expect(me.body.user.email).toBe("oauth.user@example.com");
  });

  it("rejects a state mismatch", async () => {
    mockProvider(oauth, "google", true);
    vi.mocked(oauth.buildAuthUrl).mockResolvedValue("https://accounts.google.com/");
    const start = await request(app).get("/api/auth/oauth/google/start").expect(302);
    const flowCookie = (start.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("cvgood_oauth="))!.split(";")[0];

    const cb = await request(app)
      .get("/api/auth/oauth/google/callback?code=x&state=attacker-state")
      .set("Cookie", flowCookie)
      .expect(302);
    expect(cb.headers.location).toContain("oauth=error");
  });

  describe("POST /token (native/mobile exchange)", () => {
    it("rejects unconfigured providers", async () => {
      mockProvider(oauth, "microsoft", false);
      await request(app)
        .post("/api/auth/oauth/microsoft/token")
        .send({ code: "x", redirectUri: "cvgood://oauth", codeVerifier: "a".repeat(43) })
        .expect(400);
    });

    it("exchanges a code for { user, token }", async () => {
      mockProvider(oauth, "apple", true);
      vi.mocked(oauth.exchangeCode).mockResolvedValue({
        provider: "apple",
        sub: "apple-sub-9",
        email: "native@example.com",
        emailVerified: true,
        name: "Native User",
      });
      const res = await request(app)
        .post("/api/auth/oauth/apple/token")
        .send({ code: "code-1", redirectUri: "cvgood://oauth/callback", codeVerifier: "a".repeat(43) })
        .expect(200);
      expect(res.body.user.email).toBe("native@example.com");
      expect(typeof res.body.token).toBe("string");

      // The returned bearer token authenticates further requests.
      const me = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${res.body.token}`).expect(200);
      expect(me.body.user.email).toBe("native@example.com");
    });

    it("validates the request body", async () => {
      mockProvider(oauth, "apple", true);
      await request(app).post("/api/auth/oauth/apple/token").send({ code: "x" }).expect(400);
    });
  });
});

describe("OAuth account linking (upsertOAuthUser)", () => {
  let app: Express;
  let oauth: OAuthModule;

  beforeAll(async () => {
    ({ app } = await setupApi());
    oauth = await import("../src/auth/oauth");
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("creates a passwordless user and remembers the identity", async () => {
    mockProvider(oauth, "google", true);
    vi.mocked(oauth.buildAuthUrl).mockResolvedValue("https://accounts.google.com/");
    vi.mocked(oauth.exchangeCode).mockResolvedValue({
      provider: "google",
      sub: "sub-create",
      email: "brand.new@example.com",
      emailVerified: true,
      name: "Brand New",
    });
    const res = await request(app)
      .post("/api/auth/oauth/google/token")
      .send({ code: "c", redirectUri: "cvgood://x", codeVerifier: "a".repeat(43) })
      .expect(200);
    expect(res.body.user.email).toBe("brand.new@example.com");

    // Signing in again with the same identity returns the same account.
    const again = await request(app)
      .post("/api/auth/oauth/google/token")
      .send({ code: "c", redirectUri: "cvgood://x", codeVerifier: "a".repeat(43) })
      .expect(200);
    expect(again.body.user.id).toBe(res.body.user.id);
  });

  it("links an OAuth identity to an existing account with the same verified email", async () => {
    // Password account first.
    const register = await request(app)
      .post("/api/auth/register")
      .send({ email: "link.me@example.com", password: "password123", name: "Link Me" })
      .expect(201);
    const userId = register.body.user.id;

    // OAuth sign-in with the same email links instead of duplicating.
    mockProvider(oauth, "microsoft", true);
    vi.mocked(oauth.exchangeCode).mockResolvedValue({
      provider: "microsoft",
      sub: "ms-sub-1",
      email: "link.me@example.com",
      emailVerified: true,
      name: "Link Me",
    });
    const res = await request(app)
      .post("/api/auth/oauth/microsoft/token")
      .send({ code: "c", redirectUri: "cvgood://x", codeVerifier: "a".repeat(43) })
      .expect(200);
    expect(res.body.user.id).toBe(userId);
  });

  it("refuses to link to an existing email when the provider did not verify it", async () => {
    const register = await request(app)
      .post("/api/auth/register")
      .send({ email: "unverified@example.com", password: "password123", name: "Unverified" })
      .expect(201);
    void register;

    mockProvider(oauth, "google", true);
    vi.mocked(oauth.exchangeCode).mockResolvedValue({
      provider: "google",
      sub: "sub-unverified",
      email: "unverified@example.com",
      emailVerified: false,
      name: "Unverified",
    });
    const res = await request(app)
      .post("/api/auth/oauth/google/token")
      .send({ code: "c", redirectUri: "cvgood://x", codeVerifier: "a".repeat(43) });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/sign in with your password/i);
  });
});
