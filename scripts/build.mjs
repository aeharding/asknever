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
  // Draw a clean dark-indigo rounded badge with a crisp white key silhouette & rose slash
  const pixels = Buffer.alloc(size * (size * 4 + 1));
  const r = size * 0.22;
  const cx = size / 2;
  const cy = size / 2;

  const setPixel = (x, y, red, green, blue, alpha) => {
    const off = y * (size * 4 + 1) + 1 + x * 4;
    pixels[off] = red;
    pixels[off + 1] = green;
    pixels[off + 2] = blue;
    pixels[off + 3] = alpha;
  };

  const blend = (bg, fg, a) => Math.round(bg * (1 - a) + fg * a);

  for (let y = 0; y < size; y++) {
    pixels[y * (size * 4 + 1)] = 0; // filter type None
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Signed distance to rounded rect
      const dx = Math.max(Math.abs(px - cx) - (size / 2 - r - 0.5), 0);
      const dy = Math.max(Math.abs(py - cy) - (size / 2 - r - 0.5), 0);
      const distRect = Math.hypot(dx, dy) - r;
      if (distRect > 1) {
        setPixel(x, y, 0, 0, 0, 0);
        continue;
      }

      const bgAlpha = Math.max(0, Math.min(1, 0.5 - distRect));
      // Subtle vertical gradient (#18181b -> #27272a)
      const t = py / size;
      let R = Math.round(24 + t * 18);
      let G = Math.round(24 + t * 18);
      let B = Math.round(30 + t * 24);

      // Normalized coordinates [-1, 1]
      const nx = (px - cx) / (size * 0.5);
      const ny = (py - cy) / (size * 0.5);

      // Key bow (ring centered at (-0.26, 0))
      const dBow = Math.hypot(nx + 0.26, ny);
      const inBow = dBow <= 0.27 && dBow >= 0.12;
      // Key shaft (horizontal bar from -0.02 to +0.52)
      const inShaft = nx >= -0.02 && nx <= 0.52 && Math.abs(ny) <= 0.065;
      // Key teeth
      const inTooth1 = nx >= 0.24 && nx <= 0.34 && ny >= 0.04 && ny <= 0.22;
      const inTooth2 = nx >= 0.40 && nx <= 0.50 && ny >= 0.04 && ny <= 0.18;

      if (inBow || inShaft || inTooth1 || inTooth2) {
        R = 244;
        G = 244;
        B = 248;
      }

      // Diagonal "muted" slash (#f43f5e rose) from (-0.54, -0.54) to (0.54, 0.54)
      const dSlash = Math.abs(nx - ny) / Math.SQRT2;
      const along = (nx + ny) / Math.SQRT2;
      if (Math.abs(along) <= 0.72) {
        if (dSlash <= 0.085) {
          R = 244;
          G = 63;
          B = 94;
        } else if (dSlash <= 0.135) {
          // Dark halo around slash for legibility at 16px
          R = blend(R, 24, 0.85);
          G = blend(G, 24, 0.85);
          B = blend(B, 30, 0.85);
        }
      }

      setPixel(x, y, R, G, B, Math.round(bgAlpha * 255));
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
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

    // Inject scripts MUST be self-contained IIFEs (classic scripts in MAIN/ISOLATED world)
    await build({
      entryPoints: {
        quiet: resolve(ROOT, "src/inject/quiet.ts"),
        strict: resolve(ROOT, "src/inject/strict.ts"),
        bridge: resolve(ROOT, "src/inject/bridge.ts"),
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
