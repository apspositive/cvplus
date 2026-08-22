import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as SecureStore from "expo-secure-store";
import * as api from "../lib/api";

// The API client stores tokens via the OS secure store — mock it for tests.
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const mockedSecureStore = SecureStore as jest.Mocked<typeof SecureStore>;

const originalFetch = globalThis.fetch;

function stubFetch(impl: unknown) {
  globalThis.fetch = impl as typeof fetch;
}

function jsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

const user = {
  id: "u1",
  email: "a@b.dev",
  name: "Alice",
  role: "candidate",
  createdAt: "2026-01-01T00:00:00.000Z",
  profile: { headline: "", skills: [], location: "", tags: [], bio: "" },
};

describe("mobile api client", () => {
  beforeEach(() => {
    mockedSecureStore.getItemAsync.mockClear();
    mockedSecureStore.setItemAsync.mockClear();
    mockedSecureStore.deleteItemAsync.mockClear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    api.setOnSessionExpired(null);
  });

  it("initializes base URL and token from the secure store", async () => {
    mockedSecureStore.getItemAsync.mockResolvedValueOnce("http://10.0.0.5:4000/api").mockResolvedValueOnce("token-123");
    await api.initApi();
    expect(api.getBaseUrl()).toBe("http://10.0.0.5:4000/api");
    expect(await api.getToken()).toBe("token-123");
  });

  it("sends the bearer token on authenticated requests", async () => {
    mockedSecureStore.getItemAsync.mockResolvedValue("token-123");
    await api.initApi();
    const fetchMock = jest.fn(async () => jsonResponse({ user }));
    stubFetch(fetchMock);

    await api.getMe();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toContain("/auth/me");
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("Bearer token-123");
  });

  it("uses the token-mode login endpoint", async () => {
    const fetchMock = jest.fn(async () => jsonResponse({ user, token: "fresh-token" }));
    stubFetch(fetchMock);

    const result = await api.loginToken("a@b.dev", "pw");
    expect(result.token).toBe("fresh-token");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toContain("/auth/login?token=true");
    expect(init.method).toBe("POST");
  });

  it("normalizes error bodies ({error} and {detail}) into ApiError messages", async () => {
    stubFetch(async () => jsonResponse({ error: "Invalid email or password" }, 401));
    await expect(api.loginToken("a@b.dev", "nope")).rejects.toThrow("Invalid email or password");

    stubFetch(async () => jsonResponse({ detail: "converter unreachable" }, 502));
    await expect(api.getHistory("p1")).rejects.toThrow("converter unreachable");
  });

  it("fires the session-expired hook on any 401 (except auth endpoints)", async () => {
    const onExpired = jest.fn();
    api.setOnSessionExpired(onExpired);
    mockedSecureStore.getItemAsync.mockResolvedValue("expired-token");
    await api.initApi();

    stubFetch(async () => jsonResponse({ error: "Session expired" }, 401));
    await expect(api.getMe()).rejects.toThrow("Session expired");
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it("does not fire the session-expired hook for login attempts", async () => {
    const onExpired = jest.fn();
    api.setOnSessionExpired(onExpired);
    stubFetch(async () => jsonResponse({ error: "bad credentials" }, 401));

    await expect(api.loginToken("a@b.dev", "nope")).rejects.toThrow();
    expect(onExpired).not.toHaveBeenCalled();
  });
});
