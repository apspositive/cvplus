import { describe, expect, it } from "vitest";
import archiver from "archiver";
import { ZipError, readZip } from "../src/utils/unzip";

/** Build a zip fixture with archiver (store or deflate). */
function makeZip(files: Record<string, string>, store = false): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const archive = archiver("zip", store ? { store: true } : { zlib: { level: 9 } });
    archive.on("error", reject);
    archive.on("data", (c: any) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    archive.on("end", () => resolve(Buffer.concat(chunks)));
    for (const [name, content] of Object.entries(files)) archive.append(content, { name });
    archive.finalize();
  });
}

describe("unzip", () => {
  it("reads stored (uncompressed) entries including nested paths", async () => {
    const zip = await makeZip(
      { "hello.txt": "Hello, world!", "nested/a.txt": "Nested file", "empty.txt": "" },
      true,
    );
    const map = readZip(zip);
    expect(map.size).toBe(3);
    expect(map.get("hello.txt")?.toString("utf8")).toBe("Hello, world!");
    expect(map.get("nested/a.txt")?.toString("utf8")).toBe("Nested file");
    expect(map.get("empty.txt")?.toString("utf8")).toBe("");
  });

  it("reads deflated entries", async () => {
    const zip = await makeZip({
      "main.md": "# Title\n\nSome body text here.\n",
      "sub/notes.md": "Notes\n",
    });
    const map = readZip(zip);
    expect(map.get("main.md")?.toString("utf8")).toBe("# Title\n\nSome body text here.\n");
    expect(map.get("sub/notes.md")?.toString("utf8")).toBe("Notes\n");
  });

  it("round-trips binary-ish content", async () => {
    const binary = Buffer.from([0, 1, 2, 3, 255, 254, 253]).toString("base64");
    const zip = await makeZip({ "blob.bin": binary });
    expect(readZip(zip).get("blob.bin")?.toString("utf8")).toBe(binary);
  });

  it("throws on input that is not a zip", () => {
    expect(() => readZip(Buffer.from("this is definitely not a zip file"))).toThrow();
    expect(() => readZip(Buffer.alloc(0))).toThrow();
  });

  it("throws a typed ZipError on malformed input", () => {
    expect(() => readZip(Buffer.from("garbage, no zip signature here"))).toThrow(ZipError);
  });
});
