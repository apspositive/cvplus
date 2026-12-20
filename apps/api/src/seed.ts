import type { DemoAccount } from "@cvgood/shared";
import { hashPassword, verifyPassword } from "./auth/passwords";
import { SEED_DEMO } from "./config";
import { appendVersion } from "./storage/history";
import { createProject, writeFile } from "./storage/storage";
import { publishProject } from "./storage/publishing";
import { createUser, findUser, findUserByEmail, updateUser, updateUserCredentials } from "./storage/users";

/** Demo accounts advertised by the login page when demo seeding is enabled. */
export const DEMO_ACCOUNTS: DemoAccount[] = [
  { role: "candidate", name: "Alex Candidate", email: "candidate@cvgood.dev", password: "candidate123" },
  { role: "hr", name: "Helena Recruiter", email: "hr@cvgood.dev", password: "hr123456" },
  { role: "admin", name: "Admin", email: "admin@cvgood.dev", password: "admin123" },
];

/**
 * Create a demo account if it is missing, and repair an existing one whose
 * password, role or name no longer matches the credentials advertised on the
 * login page (e.g. an older seed or a manual edit in the data directory).
 */
function ensureDemoUser(account: DemoAccount) {
  const existing = findUserByEmail(account.email);
  if (existing) {
    const patch: { passwordHash?: string; role?: DemoAccount["role"]; name?: string } = {};
    if (!existing.passwordHash || !verifyPassword(account.password, existing.passwordHash)) {
      patch.passwordHash = hashPassword(account.password);
    }
    if (existing.role !== account.role) patch.role = account.role;
    if (existing.name !== account.name) patch.name = account.name;
    if (Object.keys(patch).length === 0) {
      const user = findUser(existing.id) ?? existing;
      return { user, created: false };
    }
    return { user: updateUserCredentials(existing.id, patch), created: false };
  }
  const user = createUser({
    email: account.email,
    passwordHash: hashPassword(account.password),
    name: account.name,
    role: account.role,
  });
  return { user, created: true };
}

/**
 * Create demo accounts + a sample published CV. Idempotent: it creates any
 * missing demo account even when the user store already contains other users,
 * so the login page's demo buttons always work while SEED_DEMO is enabled.
 * Disable with SEED_DEMO=false. Never runs in test mode.
 */
export function seedDemoData(): void {
  if (process.env.NODE_ENV === "test" || !SEED_DEMO) return;

  const admin = ensureDemoUser(DEMO_ACCOUNTS[2]);
  const hr = ensureDemoUser(DEMO_ACCOUNTS[1]);
  if (hr.created) {
    updateUser(hr.user.id, { headline: "Talent acquisition, tech & design", location: "Remote" });
  }
  const candidate = ensureDemoUser(DEMO_ACCOUNTS[0]);
  if (candidate.created) {
    updateUser(candidate.user.id, {
      headline: "Full-stack engineer, 6 years",
      skills: ["TypeScript", "React", "Node.js", "Python", "PostgreSQL"],
      location: "Berlin",
      tags: ["backend", "frontend", "ai"],
      bio: "Building products end to end. Open to hybrid roles.",
    });

    // Sample CV so HR search works out of the box.
    const project = createProject({ name: "Alex Candidate — CV", format: "markdown", ownerId: candidate.user.id });
    const cv = `# Alex Candidate

Full-stack engineer with 6 years of experience building web products.

## Experience

**Senior Full-stack Engineer — Acme GmbH (2021 – now)**
- Led the migration of a monolith to React + Node.js microservices.
- Built an internal AI assistant used by 2k employees.

**Full-stack Engineer — StartupXYZ (2018 – 2021)**
- Shipped a TypeScript SDK with 40k monthly downloads.
- Reduced API latency by 60% with PostgreSQL tuning.

## Skills

TypeScript, React, Node.js, Python, PostgreSQL, Docker, AWS

## Education

MSc Computer Science — TU Berlin

## Contact

Available through CVgood messaging.
`;
    writeFile(project.id, "main.md", cv);
    appendVersion({
      projectId: project.id,
      filePath: "main.md",
      content: cv,
      message: "Initial CV",
      authorId: candidate.user.id,
    });
    publishProject(project.id, candidate.user.id);
  }

  if (admin.created || hr.created || candidate.created) {
    console.log("[api] Seeded demo accounts:");
    console.log("[api]   admin     admin@cvgood.dev / admin123");
    console.log("[api]   hr        hr@cvgood.dev / hr123456");
    console.log("[api]   candidate candidate@cvgood.dev / candidate123");
  }
}

/** Demo accounts available on this server (empty when demo seeding is off). */
export function availableDemoAccounts(): DemoAccount[] {
  if (process.env.NODE_ENV === "test" || !SEED_DEMO) return [];
  // Ensure the accounts exist even if startup seeding was skipped for any reason.
  seedDemoData();
  return DEMO_ACCOUNTS.filter((account) => findUserByEmail(account.email) !== null);
}
