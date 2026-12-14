#!/usr/bin/env node
// Post-processes the generated Safari Web Extension Xcode project:
// - Syncs MARKETING_VERSION from package.json and CURRENT_PROJECT_VERSION (default 1)
// - Sets deployment targets to macOS 26.0 / iOS 26.0 (fixes Safari 18 excludeMatches FB16590857)
// - Adds ITSAppUsesNonExemptEncryption=NO and macOS LSApplicationCategoryType
// - Keeps macOS host app outgoing network entitlement required by sandboxed WKWebView (CSP enforces connect-src 'none')
// - Flattens iOS 1024x1024 AppIcon to opaque RGB PNG (no alpha channel for App Store Connect)
// - Applies polished AskNever host app UI from safari-template/
// - Optionally sets DEVELOPMENT_TEAM from APPLE_TEAM_ID env var (never hardcoded in git)

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const PKG = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
const OUT_DIR = resolve(process.argv[2] || resolve(ROOT, "safari-xcode"));
const PROJ_DIR = resolve(OUT_DIR, "AskNever");
const XCPROJ_PATH = resolve(PROJ_DIR, "AskNever.xcodeproj/project.xcproj");
const VERSION = PKG.version;
const BUILD_NUM = process.env.SAFARI_BUILD_NUMBER || "1";
const TEAM_ID = (process.env.APPLE_TEAM_ID || "").trim();

function parseRelaxedJson(text) {
  // Strip trailing commas before ] or } (Xcode 27 .xcproj uses trailing commas)
  const cleaned = text.replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(cleaned);
}

function patchProjectFile() {
  if (!existsSync(XCPROJ_PATH)) {
    throw new Error(`Expected Xcode 27 project.xcproj at ${XCPROJ_PATH}`);
  }
  const proj = parseRelaxedJson(readFileSync(XCPROJ_PATH, "utf8"));

  for (const target of proj.targets) {
    const bs = target["build-settings"] || {};
    bs.MARKETING_VERSION = VERSION;
    bs.CURRENT_PROJECT_VERSION = BUILD_NUM;
    bs.CODE_SIGN_STYLE = "Automatic";

    if (TEAM_ID) {
      bs.DEVELOPMENT_TEAM = TEAM_ID;
    }

    if (bs.SDKROOT === "macosx") {
      bs.MACOSX_DEPLOYMENT_TARGET = "26.0";
      // WKWebView inside macOS App Sandbox requires com.apple.security.network.client
      // on the host app to spawn its WebContent/Networking XPC processes (even for
      // local file:// HTML). Zero network access is enforced via CSP (connect-src 'none').
      if (target["product-type"] === "application") {
        bs.ENABLE_OUTGOING_NETWORK_CONNECTIONS = "YES";
      }
    } else if (bs.SDKROOT === "iphoneos") {
      bs.IPHONEOS_DEPLOYMENT_TARGET = "26.0";
    }

    target["build-settings"] = bs;
  }

  writeFileSync(XCPROJ_PATH, JSON.stringify(proj, null, 2) + "\n");
  console.log(
    `Patched project.xcproj (v${VERSION} build ${BUILD_NUM}, macOS/iOS 26.0${TEAM_ID ? `, team ${TEAM_ID}` : ""})`,
  );
}

function plistSet(plistPath, key, type, value) {
  try {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :${key} ${value}`, plistPath], {
      stdio: "ignore",
    });
  } catch {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", `Add :${key} ${type} ${value}`, plistPath], {
      stdio: "inherit",
    });
  }
}

function patchInfoPlists() {
  const macPlist = resolve(PROJ_DIR, "macOS (App)/Info.plist");
  const iosPlist = resolve(PROJ_DIR, "iOS (App)/Info.plist");

  plistSet(macPlist, "ITSAppUsesNonExemptEncryption", "bool", "false");
  plistSet(macPlist, "LSApplicationCategoryType", "string", "public.app-category.utilities");
  plistSet(iosPlist, "ITSAppUsesNonExemptEncryption", "bool", "false");
  console.log("Patched macOS & iOS Info.plist (ITSAppUsesNonExemptEncryption=NO, LSApplicationCategoryType)");
}

function flattenIosAppIcon() {
  const iconPath = resolve(
    PROJ_DIR,
    "Shared (App)/Assets.xcassets/AppIcon.appiconset/universal-icon-1024@1x.png",
  );
  if (!existsSync(iconPath)) return;

  const swiftScript = `
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let path = CommandLine.arguments[1]
let url = URL(fileURLWithPath: path)
guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
      let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
    fputs("Failed to load icon\\n", stderr)
    exit(1)
}
let w = img.width
let h = img.height
let cs = CGColorSpace(name: CGColorSpace.sRGB)!
guard let ctx = CGContext(
    data: nil,
    width: w,
    height: h,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: cs,
    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
) else {
    fputs("Failed to create CGContext\\n", stderr)
    exit(1)
}
ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
guard let flat = ctx.makeImage(),
      let dst = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
    fputs("Failed to create PNG destination\\n", stderr)
    exit(1)
}
CGImageDestinationAddImage(dst, flat, nil)
if !CGImageDestinationFinalize(dst) {
    fputs("Failed to finalize PNG\\n", stderr)
    exit(1)
}
`;
  execFileSync("swift", ["-e", swiftScript, iconPath], { stdio: "inherit" });
  console.log("Flattened iOS universal-icon-1024@1x.png (removed alpha channel)");
}

function applyHostAppTemplate() {
  const tplDir = resolve(ROOT, "safari-template");
  const resDir = resolve(PROJ_DIR, "Shared (App)/Resources");

  const mainHtml = readFileSync(resolve(tplDir, "Main.html"), "utf8").replace(
    /AskNever v[0-9]+\.[0-9]+\.[0-9]+/g,
    `AskNever v${VERSION}`,
  );
  writeFileSync(resolve(resDir, "Base.lproj/Main.html"), mainHtml);
  cpSync(resolve(tplDir, "Style.css"), resolve(resDir, "Style.css"));
  cpSync(resolve(tplDir, "Script.js"), resolve(resDir, "Script.js"));
  cpSync(resolve(ROOT, "dist/safari/icons/icon-256.png"), resolve(resDir, "Icon.png"));

  // Update ViewController.swift for iOS scrolling and clean dark-mode background
  const vcPath = resolve(PROJ_DIR, "Shared (App)/ViewController.swift");
  let vc = readFileSync(vcPath, "utf8");
  vc = vc.replace(
    "self.webView.scrollView.isScrollEnabled = false",
    `self.webView.scrollView.isScrollEnabled = true
        self.webView.isOpaque = false
        self.webView.backgroundColor = .clear
        self.webView.scrollView.backgroundColor = .clear`,
  );
  writeFileSync(vcPath, vc);

  // Resize macOS window from 425x325 to 520x660 so setup guide + highlights fit cleanly
  const sbPath = resolve(PROJ_DIR, "macOS (App)/Base.lproj/Main.storyboard");
  let sb = readFileSync(sbPath, "utf8");
  sb = sb.replaceAll('width="425" height="325"', 'width="520" height="660"');
  writeFileSync(sbPath, sb);

  console.log("Applied polished AskNever host app UI template");
}

patchProjectFile();
patchInfoPlists();
flattenIosAppIcon();
applyHostAppTemplate();
