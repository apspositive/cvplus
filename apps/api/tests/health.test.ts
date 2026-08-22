import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { setupApi } from "./helpers";

describe("GET /api/health", () => {
  let app: Express;

  beforeAll(async () => {
    ({ app } = await setupApi());
  });

  it("returns 200 and reports the converter as unreachable when it is down", async () => {
    const res = await request(app).get("/api/health").expect(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.version).toBe("1.0.0");
    expect(res.body.services.converter.reachable).toBe(false);
    expect(typeof res.body.services.converter.error).toBe("string");
    expect(res.body.services.converter.error.length).toBeGreaterThan(0);
  });
});
