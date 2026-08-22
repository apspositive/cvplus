import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { setupApi } from "./helpers";

describe("convert proxy (converter offline)", () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await setupApi());
  });

  it("proxies /api/convert/to and reports 502 when the converter is down", async () => {
    const res = await request(app)
      .post("/api/convert/to")
      .send({ from: "markdown", to: "latex", content: "# Hi\n" })
      .expect(502);
    expect((res.body.detail as string) ?? "").toMatch(/converter/i);
  });

  it("proxies /api/convert/extract-text and reports 502 when the converter is down", async () => {
    const res = await request(app)
      .post("/api/convert/extract-text")
      .send({ base64: "aGVsbG8=" })
      .expect(502);
    expect((res.body.detail as string) ?? "").toMatch(/converter/i);
  });

  it("proxies /api/convert/tools and reports 502 when the converter is down", async () => {
    const res = await request(app).get("/api/convert/tools").expect(502);
    expect((res.body.detail as string) ?? "").toMatch(/converter/i);
  });

  it("validates the conversion payload before proxying", async () => {
    await request(app).post("/api/convert/to").send({}).expect(400);
  });
});
