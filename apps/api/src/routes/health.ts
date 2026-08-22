import { Router } from "express";
import { converterClient } from "../converter";
import { asyncHandler } from "../utils/errors";

const router = Router();

router.get(
  "/health",
  asyncHandler(async (_req, res) => {
    const converter = await converterClient.health();
    res.json({
      status: "ok",
      version: "1.0.0",
      services: {
        converter: { reachable: converter.reachable, ...(converter.error ? { error: converter.error } : {}) },
      },
    });
  }),
);

export default router;
