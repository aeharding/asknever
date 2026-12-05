#!/usr/bin/env node
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const PKG = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
const TARGETS = ["chrome", "firefox", "safari"];

// --- Minimal zero-dep PNG generator for crisp toolbar/store icons ---
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crcBuf]);
}

function renderIconPng(size) {
  // 4x4 supersampled vibrant rose badge (#e11d48 -> #be123c) with an oversized,
  // high-contrast white key silhouette and crisp diagonal slash — legible even at 16px.
  const pixels = Buffer.alloc(size * (size * 4 + 1));
  const SS = 4;

  function sample(u, v) {
    // u, v in [-1, 1]
    // Full-bleed rounded square (small 4% margin so it fills the toolbar slot cleanly)
    const half = 0.94;
    const rad = 0.36;
    const dx = Math.max(Math.abs(u) - (half - rad), 0);
    const dy = Math.max(Math.abs(v) - (half - rad), 0);
    if (Math.hypot(dx, dy) > rad) return [0, 0, 0, 0];

    // Vibrant rose-red gradient (pops on both light and dark browser toolbars)
    const t = (v + 1) * 0.5;
    let R = Math.round(235 - t * 38); // #eb1e4c -> #c5133d
    let G = Math.round(30 - t * 12);
    let B = Math.round(76 - t * 18);

    // Oversized horizontal chunky white key (SF Symbols key.slash.fill proportions)
    const hBow = Math.hypot(u + 0.42, v);
    const keyHit =
      (hBow <= 0.32 && hBow >= 0.13) ||
      (u >= -0.14 && u <= 0.74 && Math.abs(v) <= 0.105) ||
      (u >= 0.32 && u <= 0.46 && v >= 0.06 && v <= 0.34) ||
      (u >= 0.58 && u <= 0.72 && v >= 0.06 && v <= 0.28);

    if (keyHit) {
      R = 255;
      G = 255;
      B = 255;
    }

    // Crisp white rounded-cap diagonal slash with rose cutout halo (SF Symbols style)
    const dSlash = Math.abs(u - v) * Math.SQRT1_2;
    const along = Math.abs(u + v) * Math.SQRT1_2;
    const capDist = Math.hypot(dSlash, Math.max(along - 0.68, 0));
    if (capDist <= 0.075) {
      R = 255;
      G = 255;
      B = 255;
    } else if (capDist <= 0.145) {
      R = Math.round(235 - t * 38);
      G = Math.round(30 - t * 12);
      B = Math.round(76 - t * 18);
    }

    return [R, G, B, 255];
  }

  for (let y = 0; y < size; y++) {
    pixels[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rSum = 0, gSum = 0, bSum = 0, aSum = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = ((x + (sx + 0.5) / SS) / size) * 2 - 1;
          const v = ((y + (sy + 0.5) / SS) / size) * 2 - 1;
          const [sr, sg, sb, sa] = sample(u, v);
          rSum += sr * sa;
          gSum += sg * sa;
          bSum += sb * sa;
          aSum += sa;
        }
      }
      const off = y * (size * 4 + 1) + 1 + x * 4;
      const alpha = aSum / (SS * SS);
      if (alpha > 0) {
        pixels[off] = Math.round(rSum / aSum);
        pixels[off + 1] = Math.round(gSum / aSum);
        pixels[off + 2] = Math.round(bSum / aSum);
        pixels[off + 3] = Math.round(alpha);
      } else {
        pixels[off] = 0;
        pixels[off + 1] = 0;
        pixels[off + 2] = 0;
        pixels[off + 3] = 0;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(pixels, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function makeManifest(target) {
  const base = {
    manifest_version: 3,
    name: "AskNever",
    version: PKG.version,
    description:
      "Silence passkey enrollment nags at the WebAuthn API layer. Zero DOM/CSS blocking. Customizable whitelist or blacklist.",
    icons: {
      16: "icons/icon-16.png",
      32: "icons/icon-32.png",
      48: "icons/icon-48.png",
      128: "icons/icon-128.png",
    },
    action: {
      default_title: "AskNever — Passkey API Control",
      default_popup: "popup.html",
      default_icon: {
        16: "icons/icon-16.png",
        32: "icons/icon-32.png",
        48: "icons/icon-48.png",
      },
    },
    options_ui: {
      page: "options.html",
      open_in_tab: true,
    },
    permissions: ["storage", "scripting", "alarms", "activeTab"],
    host_permissions: ["http://*/*", "https://*/*"],
    content_security_policy: {
      extension_pages: "default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none';",
    },
  };

  if (target === "chrome") {
    base.background = {
      service_worker: "background.js",
      type: "module",
    };
    base.minimum_chrome_version = "102";
  } else if (target === "firefox") {
    base.background = {
      scripts: ["background.js"],
      type: "module",
    };
    base.browser_specific_settings = {
      gecko: {
        id: "asknever@harding.dev",
        strict_min_version: "128.0",
        data_collection_permissions: {
          required: ["none"],
        },
      },
    };
  } else if (target === "safari") {
    // Non-persistent event page works seamlessly across macOS & iOS Safari 18+
    base.background = {
      scripts: ["background.js"],
      persistent: false,
    };
  }

  return base;
}

async function buildAll() {
  const iconBuffers = new Map();
  for (const size of [16, 32, 48, 128, 256]) {
    iconBuffers.set(size, renderIconPng(size));
  }

  for (const target of TARGETS) {
    const outDir = resolve(ROOT, "dist", target);
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(resolve(outDir, "icons"), { recursive: true });
    mkdirSync(resolve(outDir, "inject"), { recursive: true });

    // Background script: ESM for Chrome/Firefox, IIFE for Safari non-persistent event page
    await build({
      entryPoints: [resolve(ROOT, "src/background/index.ts")],
      bundle: true,
      format: target === "safari" ? "iife" : "esm",
      target: ["chrome102", "firefox128", "safari18"],
      outfile: resolve(outDir, "background.js"),
      minify: false,
      sourcemap: false,
    });

    // Single MAIN-world WebAuthn disable script (classic IIFE, zero DOM/event footprint)
    await build({
      entryPoints: {
        "disable-webauthn": resolve(ROOT, "src/inject/disable-webauthn.ts"),
      },
      bundle: true,
      format: "iife",
      target: ["chrome102", "firefox128", "safari18"],
      outdir: resolve(outDir, "inject"),
      minify: false,
      sourcemap: false,
    });

    // Popup & Options UI scripts
    await build({
      entryPoints: {
        popup: resolve(ROOT, "src/popup/popup.ts"),
        options: resolve(ROOT, "src/options/options.ts"),
      },
      bundle: true,
      format: "iife",
      target: ["chrome102", "firefox128", "safari18"],
      outdir: outDir,
      minify: false,
      sourcemap: false,
    });

    // Static HTML/CSS
    cpSync(resolve(ROOT, "src/popup/popup.html"), resolve(outDir, "popup.html"));
    cpSync(resolve(ROOT, "src/popup/popup.css"), resolve(outDir, "popup.css"));
    cpSync(resolve(ROOT, "src/options/options.html"), resolve(outDir, "options.html"));
    cpSync(resolve(ROOT, "src/options/options.css"), resolve(outDir, "options.css"));

    // Icons
    for (const [size, buf] of iconBuffers) {
      writeFileSync(resolve(outDir, `icons/icon-${size}.png`), buf);
    }

    // Target manifest.json
    writeFileSync(
      resolve(outDir, "manifest.json"),
      JSON.stringify(makeManifest(target), null, 2) + "\n",
    );
  }

  console.log(`Built AskNever v${PKG.version} for: ${TARGETS.join(", ")}`);
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
