import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { setupApi, sseParser } from "./helpers";

describe("AI assistant API", () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await setupApi());
  });

  it("lists the three providers with internal configured and keys masked", async () => {
    const res = await request(app).get("/api/ai/providers").expect(200);
    expect(res.body.providers).toHaveLength(3);
    expect(res.body.providers.map((p: any) => p.id)).toEqual(["internal", "openai", "gemini"]);

    const internal = res.body.providers.find((p: any) => p.id === "internal");
    expect(internal.configured).toBe(true);
    expect(internal.requiresKey).toBe(false);

    expect(res.body.openai.apiKeySet).toBe(false);
    expect(res.body.openai.apiKey).toBeUndefined();
    expect(res.body.openai.baseUrl).toBe("https://api.openai.com/v1");
    expect(res.body.gemini.apiKeySet).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain("apiKey\":\"");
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
});
