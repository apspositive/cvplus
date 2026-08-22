import zlib from "node:zlib";

/**
 * Minimal ZIP reader using only Node built-ins (zlib).
 *
 * Parses the End Of Central Directory record, walks the central directory and
 * reads each local file header to locate the data. Supports "stored" (method 0)
 * and "deflate" (method 8) entries. All multi-byte integers are little-endian.
 *
 * Returns a Map of archive-relative path -> decompressed content.
 */

const EOCD_SIG = 0x06054b50; // "PK\x05\x06"
const CD_SIG = 0x02014b50; // "PK\x01\x02"
const LOCAL_SIG = 0x04034b50; // "PK\x03\x04"

const MAX_COMMENT_LEN = 0xffff;

/**
 * Safety cap for the total uncompressed size of an archive. Cloud pull is
 * user-initiated, but a malicious/corrupt archive must not exhaust memory.
 * 256 MB is far beyond any real project export.
 */
const MAX_UNCOMPRESSED_TOTAL = 256 * 1024 * 1024;

/** Thrown when the buffer is not a valid/readable zip archive. */
export class ZipError extends Error {}

function u16(view: DataView, offset: number): number {
  if (offset < 0 || offset + 2 > view.byteLength) throw new ZipError("Malformed zip: unexpected end of data");
  return view.getUint16(offset, true);
}

function u32(view: DataView, offset: number): number {
  if (offset < 0 || offset + 4 > view.byteLength) throw new ZipError("Malformed zip: unexpected end of data");
  return view.getUint32(offset, true);
}

interface CentralEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

export function readZip(buf: Buffer): Map<string, Buffer> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  // EOCD is 22 bytes + an optional comment; scan backwards from the end.
  let eocdOffset = -1;
  const firstCandidate = Math.max(0, buf.length - 22 - MAX_COMMENT_LEN);
  for (let i = buf.length - 22; i >= firstCandidate; i--) {
    if (u32(view, i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new ZipError("Not a zip file: end of central directory not found");

  const totalEntries = u16(view, eocdOffset + 10);
  const cdOffset = u32(view, eocdOffset + 16);

  const entries: CentralEntry[] = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (u32(view, pos) !== CD_SIG) break; // tolerate truncated listings
    const method = u16(view, pos + 10);
    const compressedSize = u32(view, pos + 20);
    const nameLen = u16(view, pos + 28);
    const extraLen = u16(view, pos + 30);
    const commentLen = u16(view, pos + 32);
    const localOffset = u32(view, pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    entries.push({ name, method, compressedSize, localOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }

  const out = new Map<string, Buffer>();
  let totalUncompressed = 0;
  for (const entry of entries) {
    if (entry.name.endsWith("/")) continue; // directory entry
    if (u32(view, entry.localOffset) !== LOCAL_SIG) continue;
    const nameLen = u16(view, entry.localOffset + 26);
    const extraLen = u16(view, entry.localOffset + 28);
    const dataStart = entry.localOffset + 30 + nameLen + extraLen;
    const data = buf.subarray(dataStart, dataStart + entry.compressedSize);

    let content: Buffer;
    if (entry.method === 0) {
      content = data; // stored
    } else if (entry.method === 8) {
      content = zlib.inflateRawSync(data); // deflate
    } else {
      continue; // unsupported compression method
    }
    totalUncompressed += content.length;
    if (totalUncompressed > MAX_UNCOMPRESSED_TOTAL) {
      throw new ZipError("Archive too large to extract safely");
    }
    out.set(entry.name, content);
  }
  return out;
}
