import assert from "node:assert/strict";
import test from "node:test";
import { ALL_HTTP_MATCHES, buildContentScriptPlan } from "../src/background/registrar.ts";
import { DEFAULT_SETTINGS } from "../src/shared/storage.ts";

test("Disabled AskNever registers zero scripts", () => {
  const plan = buildContentScriptPlan({ ...DEFAULT_SETTINGS, enabled: false });
  assert.deepEqual(plan, []);
});

test("Whitelist mode registers global quiet script excluding whitelist, temp allows, and strict overrides", () => {
  const now = 1_000_000;
  const plan = buildContentScriptPlan(
    {
      ...DEFAULT_SETTINGS,
      mode: "whitelist",
      defaultLevel: "quiet",
      whitelist: [{ host: "id.home.arpa", includeSubdomains: false }],
      siteLevels: [{ host: "google.com", includeSubdomains: true, level: "strict" }],
      tempAllows: [
        { host: "github.com", includeSubdomains: true, expiresAt: now + 60_000 },
        { host: "expired.com", includeSubdomains: false, expiresAt: now - 1 },
      ],
    },
    now,
  );

  const quiet = plan.find((s) => s.id === "asknever-quiet")!;
  const strict = plan.find((s) => s.id === "asknever-strict")!;
  const bridge = plan.find((s) => s.id === "asknever-bridge")!;

  assert.deepEqual(quiet.matches, ALL_HTTP_MATCHES);
  assert.equal(quiet.world, "MAIN");
  assert.equal(quiet.runAt, "document_start");
  assert.ok(quiet.excludeMatches?.includes("https://id.home.arpa/*"));
  assert.ok(quiet.excludeMatches?.includes("https://*.github.com/*"));
  assert.ok(quiet.excludeMatches?.includes("https://*.google.com/*"));
  assert.ok(!quiet.excludeMatches?.includes("https://expired.com/*"));

  assert.deepEqual(strict.matches, [
    "http://google.com/*",
    "https://google.com/*",
    "http://*.google.com/*",
    "https://*.google.com/*",
  ]);
  assert.ok(strict.excludeMatches?.includes("https://id.home.arpa/*"));
  assert.ok(strict.excludeMatches?.includes("https://*.github.com/*"));

  assert.equal(bridge.world, "ISOLATED");
  assert.deepEqual(bridge.matches, ALL_HTTP_MATCHES);
  assert.ok(bridge.excludeMatches?.includes("https://id.home.arpa/*"));
  assert.ok(!bridge.excludeMatches?.includes("https://*.google.com/*"));
});

test("Blacklist mode registers zero scripts when empty, and only listed sites when populated", () => {
  const emptyPlan = buildContentScriptPlan({
    ...DEFAULT_SETTINGS,
    mode: "blacklist",
    blacklist: [],
  });
  assert.deepEqual(emptyPlan, []);

  const now = 1_000_000;
  const plan = buildContentScriptPlan(
    {
      ...DEFAULT_SETTINGS,
      mode: "blacklist",
      blacklist: [
        { host: "google.com", includeSubdomains: true, level: "quiet" },
        { host: "accounts.google.com", includeSubdomains: false, level: "strict" },
      ],
      tempAllows: [{ host: "mail.google.com", includeSubdomains: false, expiresAt: now + 60_000 }],
    },
    now,
  );

  const quiet = plan.find((s) => s.id === "asknever-quiet")!;
  const strict = plan.find((s) => s.id === "asknever-strict")!;
  const bridge = plan.find((s) => s.id === "asknever-bridge")!;

  assert.ok(quiet.matches.includes("https://*.google.com/*"));
  // Strict subdomain excluded from quiet script so they never double-register
  assert.ok(quiet.excludeMatches?.includes("https://accounts.google.com/*"));
  assert.ok(quiet.excludeMatches?.includes("https://mail.google.com/*"));

  assert.deepEqual(strict.matches, [
    "http://accounts.google.com/*",
    "https://accounts.google.com/*",
  ]);
  assert.equal(bridge.world, "ISOLATED");
  assert.ok(bridge.matches.includes("https://accounts.google.com/*"));
  assert.ok(bridge.matches.includes("https://*.google.com/*"));
});
