import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { setupApi, sseParser } from "./helpers";

describe("AI assistant API", () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await setupApi());
  });

  it("lists the Interview Assistant provider catalogue with internal configured and keys masked", async () => {
    const res = await request(app).get("/api/ai/providers").expect(200);
    expect(res.body.providers.map((p: any) => p.id)).toEqual([
      "internal",
      "deepseek",
      "gemini",
      "openai",
      "anthropic",
      "openrouter",
      "groq",
      "mistral",
      "xai",
      "ollama",
      "lmstudio",
      "custom",
      "browser",
    ]);

    const internal = res.body.providers.find((p: any) => p.id === "internal");
    expect(internal.configured).toBe(true);
    expect(internal.requiresKey).toBe(false);

    const ollama = res.body.providers.find((p: any) => p.id === "ollama");
    expect(ollama.configured).toBe(true);
    expect(ollama.requiresKey).toBe(false);
    expect(ollama.defaultBaseUrl).toBe("http://127.0.0.1:11434/v1");

    const anthropic = res.body.providers.find((p: any) => p.id === "anthropic");
    expect(anthropic.configured).toBe(false);
    expect(anthropic.suggestedModels).toContain("claude-sonnet-4-5");

    expect(res.body.openai.apiKeySet).toBe(false);
    expect(res.body.openai.apiKey).toBeUndefined();
    expect(res.body.openai.baseUrl).toBe("https://api.openai.com/v1");
    expect(res.body.gemini.apiKeySet).toBe(false);
    expect(res.body.providerConfigs.deepseek.model).toBe("deepseek-chat");
    expect(typeof res.body.defaultSystemPrompt).toBe("string");
    expect(JSON.stringify(res.body)).not.toContain("apiKey\":\"");

    // Google Gemini API + Browser (Gemini web / Google online) are both present.
    const gemini = res.body.providers.find((p: any) => p.id === "gemini");
    expect(gemini).toMatchObject({ name: "Google Gemini API", category: "hosted", requiresKey: true });
    expect(gemini.suggestedModels).toEqual(["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"]);
    const browser = res.body.providers.find((p: any) => p.id === "browser");
    expect(browser).toMatchObject({
      name: "Browser (Gemini web)",
      category: "browser",
      isBrowser: true,
      requiresKey: false,
      configured: true,
      defaultModel: "gemini-web",
    });
    expect(res.body.browser).toMatchObject({
      chatUrl: "https://gemini.google.com/app",
      automation: true,
      background: true,
    });
    // Provider grouping matches Interview Assistant's Hosted / Local / Browser sections.
    expect(res.body.providers.filter((p: any) => p.category === "hosted").map((p: any) => p.id)).toEqual([
      "deepseek",
      "gemini",
      "openai",
      "anthropic",
      "openrouter",
      "groq",
      "mistral",
      "xai",
    ]);
    expect(res.body.providers.filter((p: any) => p.category === "local").map((p: any) => p.id)).toEqual([
      "ollama",
      "lmstudio",
      "custom",
    ]);
  });

  it("persists Browser (Gemini web) settings and reports automation as required", async () => {
    const saved = await request(app)
      .put("/api/ai/settings")
      .send({
        browser: {
          chatUrl: "https://gemini.google.com/app",
          automation: false,
          background: false,
          executablePath: "/custom/chrome",
        },
      })
      .expect(200);
    expect(saved.body.browser).toMatchObject({
      chatUrl: "https://gemini.google.com/app",
      automation: false,
      background: false,
      executablePath: "/custom/chrome",
    });

    // Automation disabled → chat errors immediately without launching a browser.
    const res = await request(app)
      .post("/api/ai/chat")
      .buffer(true)
      .parse(sseParser())
      .send({ provider: "browser", messages: [{ role: "user", content: "hi" }] })
      .expect(200);
    expect(res.body as string).toContain("Browser automation is disabled");

    // Restore defaults for later tests.
    await request(app)
      .put("/api/ai/settings")
      .send({ browser: { automation: true, background: true, executablePath: "" } })
      .expect(200);
  });

  it("reports Chromium discovery status for Browser (Gemini web)", async () => {
    const res = await request(app).get("/api/ai/browser/status").expect(200);
    expect(typeof res.body.available).toBe("boolean");
    if (res.body.available) {
      expect(typeof res.body.name).toBe("string");
      expect(typeof res.body.path).toBe("string");
    }
  });

  it("saves settings, persists them and never leaks the key", async () => {
    const saved = await request(app)
      .put("/api/ai/settings")
      .send({ openai: { apiKey: "sk-test-123", baseUrl: "http://localhost:11434/v1", model: "llama3" } })
      .expect(200);
    expect(saved.body.openai.apiKeySet).toBe(true);
    expect(saved.body.openai.baseUrl).toBe("http://localhost:11434/v1");
    expect(saved.body.openai.model).toBe("llama3");
    expect(JSON.stringify(saved.body)).not.toContain("sk-test-123");

    // Persisted across requests.
    const providers = await request(app).get("/api/ai/providers").expect(200);
    const openai = providers.body.providers.find((p: any) => p.id === "openai");
    expect(openai.configured).toBe(true);
  });

  it("keeps an existing key when the patch sends an empty apiKey", async () => {
    const res = await request(app).put("/api/ai/settings").send({ openai: { apiKey: "" } }).expect(200);
    expect(res.body.openai.apiKeySet).toBe(true);
  });

  it("rejects invalid settings payloads", async () => {
    await request(app).put("/api/ai/settings").send({ activeProvider: "nope" }).expect(400);
  });

  it("streams chat from the internal provider as SSE", async () => {
    const res = await request(app)
      .post("/api/ai/chat")
      .buffer(true)
      .parse(sseParser())
      .send({
        provider: "internal",
        messages: [{ role: "user", content: "Summarize the document" }],
        document: {
          name: "doc.md",
          format: "markdown",
          content: "Alpha beta gamma. Beta gamma delta. Gamma delta epsilon.",
        },
      })
      .expect(200);

    const text = res.body as string;
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(text).toContain("data: ");
    expect(text).toContain("Summary (extractive, local):");
    expect(text).toContain('"done":true');
    expect(text).toContain('"provider":"internal"');
  });

  it("rejects chat requests without messages", async () => {
    await request(app)
      .post("/api/ai/chat")
      .buffer(true)
      .parse(sseParser())
      .send({ provider: "internal", messages: [] })
      .expect(400);
  });

  it("accepts up to four documents of context but rejects more", async () => {
    const docs = [1, 2, 3, 4].map((i) => ({ name: `doc${i}.md`, format: "markdown", content: `Document ${i} content` }));
    const res = await request(app)
      .post("/api/ai/chat")
      .buffer(true)
      .parse(sseParser())
      .send({
        provider: "internal",
        messages: [{ role: "user", content: "Summarize the documents" }],
        documents: docs,
      })
      .expect(200);
    expect(res.body as string).toContain("Summary (extractive, local):");

    await request(app)
      .post("/api/ai/chat")
      .send({
        provider: "internal",
        messages: [{ role: "user", content: "hi" }],
        documents: [...docs, { name: "doc5.md", content: "Five" }],
      })
      .expect(400);
  });

  it("saves per-provider configs and custom system prompt without leaking keys", async () => {
    const res = await request(app)
      .put("/api/ai/settings")
      .send({
        activeProvider: "deepseek",
        providers: { deepseek: { apiKey: "ds-secret", model: "deepseek-reasoner" } },
        customSystemPrompt: "Be terse.",
      })
      .expect(200);
    expect(res.body.activeProvider).toBe("deepseek");
    expect(res.body.providerConfigs.deepseek).toMatchObject({ apiKeySet: true, model: "deepseek-reasoner" });
    expect(res.body.customSystemPrompt).toBe("Be terse.");
    expect(JSON.stringify(res.body)).not.toContain("ds-secret");
    // Restore defaults for later tests.
    await request(app).put("/api/ai/settings").send({ activeProvider: "internal", customSystemPrompt: "" }).expect(200);
  });

  it("test endpoint reports the offline internal provider as ready", async () => {
    const res = await request(app).post("/api/ai/test").send({ provider: "internal" }).expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.provider).toBe("internal");
  });
});
