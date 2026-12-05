#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const PKG = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
const RELEASE_DIR = resolve(ROOT, "release");

mkdirSync(RELEASE_DIR, { recursive: true });

const bundles = [
  { target: "chrome", file: `asknever-${PKG.version}-chrome.zip` },
  { target: "firefox", file: `asknever-${PKG.version}-firefox.xpi` },
  { target: "safari", file: `asknever-${PKG.version}-safari.zip` },
];

for (const { target, file } of bundles) {
  const outPath = resolve(RELEASE_DIR, file);
  rmSync(outPath, { force: true });
  execFileSync("zip", ["-rq", outPath, "."], {
    cwd: resolve(ROOT, "dist", target),
    stdio: "inherit",
  });
  console.log(`Packaged release/${file}`);
}
