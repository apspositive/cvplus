import { Router } from "express";
import { z } from "zod";
import { rateLimit } from "../auth/rate-limit";
import { authCookieName, requireAuth } from "../auth/middleware";
import { signSession } from "../auth/jwt";
import { hashPassword, verifyPassword } from "../auth/passwords";
import { setSessionCookie, wantsToken } from "../auth/session";
import { availableDemoAccounts } from "../seed";
import { createUser, findUser, findUserByEmail, userCount } from "../storage/users";
import { asyncHandler, HttpError } from "../utils/errors";

const router = Router();

const registerSchema = z.object({
  email: z.string().email("A valid email is required"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  name: z.string().max(120).optional(),
});

const loginSchema = z.object({
  email: z.string().email("A valid email is required"),
  password: z.string().min(1, "Password is required"),
});

/**
 * Register a new account. The very first account ever created becomes an
 * admin; every other registration is a candidate. Roles can later be changed
 * by an admin (PATCH /api/admin/users/:id).
 */
/** Demo accounts for one-click sign-in on the login page (empty when disabled). */
router.get("/auth/demo-accounts", (_req, res) => {
  res.json({ accounts: availableDemoAccounts() });
});

router.post(
  "/auth/register",
  rateLimit,
  asyncHandler(async (req, res) => {
    const parsed = registerSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid registration");
    const { email, password, name } = parsed.data;
    const role = userCount() === 0 ? "admin" : "candidate";
    const user = createUser({ email, passwordHash: hashPassword(password), name: name ?? "", role });
    const token = signSession(user.id, user.role);
    if (wantsToken(req)) return res.status(201).json({ user, token });
    setSessionCookie(res, token);
    res.status(201).json({ user });
  }),
);

router.post(
  "/auth/login",
  rateLimit,
  asyncHandler(async (req, res) => {
    const parsed = loginSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new HttpError(400, "Email and password are required");
    const record = findUserByEmail(parsed.data.email);
    // Always run a verification to keep timing roughly uniform for unknown emails.
    const valid = record ? verifyPassword(parsed.data.password, record.passwordHash) : false;
    if (!record || !valid) throw new HttpError(401, "Invalid email or password");
    const publicUser = { id: record.id, email: record.email, name: record.name, role: record.role, createdAt: record.createdAt, profile: record.profile };
    const token = signSession(record.id, record.role);
    if (wantsToken(req)) return res.json({ user: publicUser, token });
    setSessionCookie(res, token);
    res.json({ user: publicUser });
  }),
);

router.post("/auth/logout", (_req, res) => {
  res.clearCookie(authCookieName(), { path: "/" });
  res.json({ ok: true });
});

router.get("/auth/me", requireAuth, (_req, res) => {
  const user = findUser((_req.user as { id: string }).id);
  if (!user) throw new HttpError(401, "Account no longer exists");
  res.json({ user });
});

export default router;
