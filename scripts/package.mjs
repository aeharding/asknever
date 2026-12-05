#!/usr/bin/env node
/**
 * Deterministic zero-dependency ZIP/XPI packager for reproducible builds.
 * Guarantees bit-for-bit identical archives across Linux, macOS, and CI by:
 *   - Sorting all file entries lexicographically in POSIX path order
 *   - Normalizing timestamps to SOURCE_DATE_EPOCH (default 1980-01-01T00:00:00Z)
 *   - Normalizing external file attributes to 0644 (zero UID/GID/umask leakage)
 *   - Omitting all extra fields and using deterministic deflateRawSync(level: 9)
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { posix, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { deflateRawSync } from "node:zlib";

const ROOT = resolve(import.meta.dirname, "..");
const PKG = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
const RELEASE_DIR = resolve(ROOT, "release");

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosDateTime(epochSec) {
  // DOS timestamps start at 1980-01-01 00:00:00 UTC
  const d = new Date(Math.max(epochSec, 315532800) * 1000);
  const year = Math.max(1980, Math.min(2107, d.getUTCFullYear()));
  const dosDate = ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  const dosTime = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2);
  return { dosDate, dosTime };
}

function collectFiles(baseDir) {
  const out = [];
  function walk(dir) {
    const entries = readdirSync(dir).sort();
    for (const name of entries) {
      const full = resolve(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
      } else if (st.isFile()) {
        const rel = relative(baseDir, full).split(sep).join(posix.sep);
        out.push({ rel, full });
      }
    }
  }
  walk(baseDir);
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}

export function buildDeterministicZip(sourceDir, outFile, epochSec = 315532800) {
  const files = collectFiles(sourceDir);
  const { dosDate, dosTime } = toDosDateTime(epochSec);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { rel, full } of files) {
    const nameBuf = Buffer.from(rel, "utf8");
    const raw = readFileSync(full);
    const deflated = deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    // Local file header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // signature
    lfh.writeUInt16LE(20, 4); // version needed (2.0)
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(body.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra length = 0

    localParts.push(lfh, nameBuf, body);

    // Central directory header (46 bytes + filename)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); // signature
    cdh.writeUInt16LE((3 << 8) | 20, 4); // version made by: Unix (3), spec 2.0
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(body.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk start
    cdh.writeUInt16LE(0, 36); // internal attrs
    cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38); // normalized Unix -rw-r--r--
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + body.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // start disk
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  const zipBuf = Buffer.concat([...localParts, centralBuf, eocd]);
  writeFileSync(outFile, zipBuf);
  return createHash("sha256").update(zipBuf).digest("hex");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  mkdirSync(RELEASE_DIR, { recursive: true });
  const epochEnv = process.env.SOURCE_DATE_EPOCH;
  const epochSec = epochEnv !== undefined && /^\d+$/.test(epochEnv) ? Number(epochEnv) : 315532800;

  const bundles = [
    { target: "chrome", file: `asknever-${PKG.version}-chrome.zip` },
    { target: "firefox", file: `asknever-${PKG.version}-firefox.xpi` },
    { target: "safari", file: `asknever-${PKG.version}-safari.zip` },
  ];

  const sumLines = [];
  const contentLines = [];
  for (const { target, file } of bundles) {
    const srcDir = resolve(ROOT, "dist", target);
    const outPath = resolve(RELEASE_DIR, file);
    const sha = buildDeterministicZip(srcDir, outPath, epochSec);
    sumLines.push(`${sha}  ${file}`);
    console.log(`${sha}  release/${file}`);
    for (const { rel, full } of collectFiles(srcDir)) {
      const fsha = createHash("sha256").update(readFileSync(full)).digest("hex");
      contentLines.push(`${fsha}  ${target}/${rel}`);
    }
  }

  writeFileSync(resolve(RELEASE_DIR, "SHA256SUMS"), sumLines.join("\n") + "\n");
  writeFileSync(resolve(RELEASE_DIR, "CONTENT_SHA256SUMS"), contentLines.join("\n") + "\n");
}
