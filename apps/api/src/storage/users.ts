import fs from "node:fs";
import path from "node:path";
import type { CandidateProfile, ProfilePatch, SalaryExpectation, User, UserRole } from "@cvgood/shared";
import { DATA_DIR } from "../config";
import { HttpError } from "../utils/errors";
import { atomicWriteFileSync } from "../utils/atomic";
import { newId } from "../utils/ids";

export const USERS_DIR = path.join(DATA_DIR, "users");

const EMPTY_PROFILE: CandidateProfile = { headline: "", skills: [], location: "", tags: [], bio: "" };

/** One linked OAuth identity on a user record. */
export interface OAuthIdentity {
  /** Subject id as reported by the identity provider. */
  sub: string;
  /** Email address at link time (for auditing / diagnostics). */
  email: string;
  linkedAt: string;
}

/** A pending password-reset token ("forgot password"). */
interface PasswordReset {
  token: string;
  /** Expiry as ms since epoch. */
  expiresAt: number;
}

/** Stored user record (may include a password hash and linked OAuth identities). */
interface StoredUser extends User {
  passwordHash: string;
  oauth?: Record<string, OAuthIdentity>;
  passwordReset?: PasswordReset;
}

function userFile(id: string): string {
  return path.join(USERS_DIR, `${id}.json`);
}

function readStored(id: string): StoredUser | null {
  try {
    return JSON.parse(fs.readFileSync(userFile(id), "utf8")) as StoredUser;
  } catch {
    return null;
  }
}

function writeStored(user: StoredUser): void {
  atomicWriteFileSync(userFile(user.id), JSON.stringify(user, null, 2));
}

/** Read a user by id; returns null when missing. Never returns the hash externally. */
export function findUser(id: string): User | null {
  const raw = readStored(id);
  return raw ? toPublic(raw) : null;
}

export function findUserByEmail(email: string): StoredUser | null {
  const normalized = (email ?? "").trim().toLowerCase();
  if (!normalized) return null;
  if (!fs.existsSync(USERS_DIR)) return null;
  for (const entry of fs.readdirSync(USERS_DIR)) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(USERS_DIR, entry), "utf8")) as StoredUser;
      if (raw.email === normalized) return raw;
    } catch {
      // skip corrupt user files
    }
  }
  return null;
}

/** Find a user that already has the given OAuth identity linked. */
export function findUserByOAuth(provider: string, sub: string): StoredUser | null {
  if (!fs.existsSync(USERS_DIR)) return null;
  for (const entry of fs.readdirSync(USERS_DIR)) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(USERS_DIR, entry), "utf8")) as StoredUser;
      if (raw.oauth?.[provider]?.sub === sub) return raw;
    } catch {
      // skip corrupt user files
    }
  }
  return null;
}

export function listUsers(): User[] {
  if (!fs.existsSync(USERS_DIR)) return [];
  return fs
    .readdirSync(USERS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(USERS_DIR, f), "utf8")) as StoredUser;
        // Only treat files that actually look like user records as users.
        if (typeof raw.email !== "string" || typeof raw.role !== "string") return null;
        return toPublic(raw);
      } catch {
        return null;
      }
    })
    .filter((u): u is User => u !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function userCount(): number {
  if (!fs.existsSync(USERS_DIR)) return 0;
  return fs.readdirSync(USERS_DIR).filter((f) => f.endsWith(".json")).length;
}

export function createUser(input: {
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
}): User {
  const email = input.email.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "A valid email is required");
  if (findUserByEmail(email)) throw new HttpError(409, "An account with this email already exists");
  const id = newId();
  const now = new Date().toISOString();
  const user: StoredUser = {
    id,
    email,
    name: input.name.trim() || email.split("@")[0],
    passwordHash: input.passwordHash,
    role: input.role,
    createdAt: now,
    profile: { ...EMPTY_PROFILE },
  };
  writeStored(user);
  return toPublic(user);
}

/**
 * Find-or-create a user from an OAuth identity.
 *
 * Resolution order:
 *  1. an existing account already linked to this provider+sub → return it;
 *  2. an existing account with the same (verified) email → link the identity;
 *  3. otherwise create a new account (passwordless, role per the usual rules).
 *
 * Account linking only happens when the provider verified the email, so an
 * attacker cannot hijack an existing account by signing up with a foreign id.
 */
export function upsertOAuthUser(input: {
  provider: string;
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}): User {
  const email = input.email.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new HttpError(400, "The identity provider did not return a valid email");
  }

  const byIdentity = findUserByOAuth(input.provider, input.sub);
  if (byIdentity) return toPublic(byIdentity);

  const byEmail = findUserByEmail(email);
  if (byEmail) {
    if (!input.emailVerified) {
      throw new HttpError(409, "This email is already registered — sign in with your password to link accounts");
    }
    byEmail.oauth = {
      ...(byEmail.oauth ?? {}),
      [input.provider]: { sub: input.sub, email, linkedAt: new Date().toISOString() },
    };
    writeStored(byEmail);
    return toPublic(byEmail);
  }

  const id = newId();
  const user: StoredUser = {
    id,
    email,
    name: input.name.trim() || email.split("@")[0],
    passwordHash: "", // passwordless — created via OAuth
    role: userCount() === 0 ? "admin" : "candidate",
    createdAt: new Date().toISOString(),
    profile: { ...EMPTY_PROFILE },
    oauth: { [input.provider]: { sub: input.sub, email, linkedAt: new Date().toISOString() } },
  };
  writeStored(user);
  return toPublic(user);
}

function toPublic(raw: StoredUser): User {
  return {
    id: raw.id,
    email: raw.email,
    name: raw.name,
    role: raw.role,
    createdAt: raw.createdAt,
    profile: { ...EMPTY_PROFILE, ...(raw.profile ?? {}) },
    lastSalary: raw.lastSalary ?? null,
  };
}

export function updateUser(id: string, patch: ProfilePatch): User {
  const raw = readStored(id);
  if (!raw) throw new HttpError(404, "User not found");
  if (patch.name !== undefined) raw.name = patch.name.trim() || raw.name;
  if (patch.headline !== undefined) raw.profile.headline = patch.headline;
  if (patch.skills !== undefined) raw.profile.skills = patch.skills;
  if (patch.location !== undefined) raw.profile.location = patch.location;
  if (patch.tags !== undefined) raw.profile.tags = patch.tags;
  if (patch.bio !== undefined) raw.profile.bio = patch.bio;
  writeStored(raw);
  return toPublic(raw);
}

export function setUserRole(id: string, role: UserRole): User {
  const raw = readStored(id);
  if (!raw) throw new HttpError(404, "User not found");
  raw.role = role;
  writeStored(raw);
  return toPublic(raw);
}

/** Remember the salary the user last published with (prefill for the publish form). */
export function setLastSalary(id: string, salary: SalaryExpectation): void {
  const raw = readStored(id);
  if (!raw) throw new HttpError(404, "User not found");
  raw.lastSalary = salary;
  writeStored(raw);
}

/* ------------------------------ password reset ------------------------------ */

/** Store a password-reset token with an expiry (ms since epoch). */
export function setPasswordReset(id: string, token: string, expiresAt: number): void {
  const raw = readStored(id);
  if (!raw) throw new HttpError(404, "User not found");
  raw.passwordReset = { token, expiresAt };
  writeStored(raw);
}

/** Replace the password hash (password reset). Clears any pending reset token. */
export function setPassword(id: string, passwordHash: string): void {
  const raw = readStored(id);
  if (!raw) throw new HttpError(404, "User not found");
  raw.passwordHash = passwordHash;
  delete raw.passwordReset;
  writeStored(raw);
}

/** Find a user with a matching, unexpired reset token. */
export function findUserByResetToken(token: string): StoredUser | null {
  if (!token || !fs.existsSync(USERS_DIR)) return null;
  for (const entry of fs.readdirSync(USERS_DIR)) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(USERS_DIR, entry), "utf8")) as StoredUser;
      if (raw.passwordReset?.token === token) {
        return raw.passwordReset.expiresAt > Date.now() ? raw : null;
      }
    } catch {
      // skip corrupt user files
    }
  }
  return null;
}
