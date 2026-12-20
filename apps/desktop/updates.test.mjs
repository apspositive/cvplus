import test from "node:test";
import assert from "node:assert/strict";
import { checkForUpdate } from "./updates.mjs";

test("optional update check uses only app, OS and CPU and never downgrades", async () => {
  const check = (installed, version, url = "/downloads/cv-plus/CVPlus-1.10-macos-arm64.dmg") =>
    checkForUpdate("https://example.test", installed, "darwin", "arm64", async request => {
      assert.equal(request.search, "?app=cv-plus&platform=macos&arch=arm64");
      return Response.json({ release: version ? { version, url } : null });
    });
  assert.equal((await check("1.9", "1.10")).url, "https://example.test/downloads/cv-plus/CVPlus-1.10-macos-arm64.dmg");
  assert.equal((await check("1.10.0", "1.10")).available, false);
  assert.equal((await check("2.0", "1.10")).available, false);
  assert.equal((await check("1.0", null)).available, false);
  await assert.rejects(check("1.0", "1.10", "//bad.test/file.exe"));
  await assert.rejects(check("1.0", "1.10", "/downloads/cv-plus/../../other.exe"));
});
