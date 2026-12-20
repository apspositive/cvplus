import { insecureServerProblem } from "./license.mjs";

const versionPattern = /^\d+(?:\.\d+){1,3}$/;

export async function checkForUpdate(server, current, os = process.platform, arch = process.arch, request = fetch) {
  const platform = { darwin: "macos", win32: "windows", linux: "linux" }[os];
  if (!platform || !["arm64", "x64"].includes(arch)) throw Error("Unsupported platform");
  if (insecureServerProblem(server) || !versionPattern.test(current)) throw Error("Invalid configuration");
  const url = new URL("/api/updates", server);
  url.search = new URLSearchParams({ app: "cv-plus", platform, arch });
  const response = await request(url, { signal: AbortSignal.timeout(10000), redirect: "error" });
  if (!response.ok) throw Error("Update service unavailable");
  const { release } = await response.json();
  if (release === null) return { available: false };
  if (!versionPattern.test(release?.version) || typeof release.url !== "string" ||
      !/^\/downloads\/(?:cv-plus(?:-windows|-linux)?\/)?CVPlus-[\w.-]+\.(?:dmg|zip|exe|msi|deb|tar\.gz|AppImage)$/.test(release.url)) {
    throw Error("Invalid release");
  }
  const installed = current.split(".").map(Number);
  const latest = release.version.split(".").map(Number);
  for (let i = 0; i < Math.max(installed.length, latest.length); i++) {
    const difference = (latest[i] ?? 0) - (installed[i] ?? 0);
    if (difference > 0) return { available: true, version: release.version, url: new URL(release.url, url.origin).href };
    if (difference < 0) break;
  }
  return { available: false, version: release.version };
}
