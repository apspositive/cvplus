import { hashPassword } from "./auth/passwords";
import { SEED_DEMO } from "./config";
import { appendVersion } from "./storage/history";
import { createProject, writeFile } from "./storage/storage";
import { publishProject } from "./storage/publishing";
import { createUser, updateUser, userCount } from "./storage/users";

/**
 * Create demo accounts + a sample published CV when the user store is empty.
 * Disable with SEED_DEMO=false. Never runs in test mode.
 */
export function seedDemoData(): void {
  if (process.env.NODE_ENV === "test" || !SEED_DEMO) return;
  if (userCount() > 0) return;

  const admin = createUser({
    email: "admin@cvgood.dev",
    passwordHash: hashPassword("admin123"),
    name: "Admin",
    role: "admin",
  });
  const hr = createUser({
    email: "hr@cvgood.dev",
    passwordHash: hashPassword("hr123456"),
    name: "Helena Recruiter",
    role: "hr",
  });
  updateUser(hr.id, { headline: "Talent acquisition, tech & design", location: "Remote" });
  const candidate = createUser({
    email: "candidate@cvgood.dev",
    passwordHash: hashPassword("candidate123"),
    name: "Alex Candidate",
    role: "candidate",
  });
  updateUser(candidate.id, {
    headline: "Full-stack engineer, 6 years",
    skills: ["TypeScript", "React", "Node.js", "Python", "PostgreSQL"],
    location: "Berlin",
    tags: ["backend", "frontend", "ai"],
    bio: "Building products end to end. Open to hybrid roles.",
  });

  // Sample CV so HR search works out of the box.
  const project = createProject({ name: "Alex Candidate — CV", format: "markdown", ownerId: candidate.id });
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
    authorId: candidate.id,
  });
  publishProject(project.id, candidate.id, { amount: 48000, currency: "EUR", rate: "year" });

  console.log("[api] Seeded demo accounts:");
  console.log("[api]   admin     admin@cvgood.dev / admin123");
  console.log("[api]   hr        hr@cvgood.dev / hr123456");
  console.log("[api]   candidate candidate@cvgood.dev / candidate123");
}
