#!/usr/bin/env node
/**
 * Verifies bit-for-bit build & archive reproducibility by running two clean
 * build+package cycles separated by a delay and asserting identical SHA256SUMS.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

const TEST_EPOCH = process.env.SOURCE_DATE_EPOCH ?? "1700000000";

function runBuildAndHash() {
  execFileSync(process.execPath, [resolve(ROOT, "scripts/build.mjs")], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, SOURCE_DATE_EPOCH: TEST_EPOCH },
  });
  execFileSync(process.execPath, [resolve(ROOT, "scripts/package.mjs")], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, SOURCE_DATE_EPOCH: TEST_EPOCH },
  });
  return (
    readFileSync(resolve(ROOT, "release/SHA256SUMS"), "utf8") +
    "\n" +
    readFileSync(resolve(ROOT, "release/CONTENT_SHA256SUMS"), "utf8")
  );
}

console.log("=== Reproducibility pass 1 ===");
const first = runBuildAndHash();

await new Promise((r) => setTimeout(r, 1100));

console.log("=== Reproducibility pass 2 ===");
const second = runBuildAndHash();

if (first !== second) {
  console.error("FAIL: Build output is NOT bit-for-bit reproducible!");
  console.error("Pass 1:\n" + first);
  console.error("Pass 2:\n" + second);
  process.exit(1);
}

console.log("OK: Bit-for-bit reproducible across both passes!\n" + first.trim());
