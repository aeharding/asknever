import assert from "node:assert/strict";
import test from "node:test";
import { ALL_HTTP_MATCHES, buildContentScriptPlan, SCRIPT_ID } from "../src/background/registrar.ts";
import { DEFAULT_SETTINGS } from "../src/shared/storage.ts";

test("Disabled AskNever registers zero scripts", () => {
  const plan = buildContentScriptPlan({ ...DEFAULT_SETTINGS, enabled: false });
  assert.deepEqual(plan, []);
});

test("Whitelist mode registers one MAIN-world script excluding whitelist and active temp allows", () => {
  const now = 1_000_000;
  const plan = buildContentScriptPlan(
    {
      ...DEFAULT_SETTINGS,
      mode: "whitelist",
      whitelist: [{ host: "id.home.arpa", includeSubdomains: false }],
      tempAllows: [
        { host: "github.com", includeSubdomains: true, expiresAt: now + 60_000 },
        { host: "expired.com", includeSubdomains: false, expiresAt: now - 1 },
      ],
    },
    now,
  );

  assert.equal(plan.length, 1);
  const script = plan[0]!;
  assert.equal(script.id, SCRIPT_ID);
  assert.equal(script.world, "MAIN");
  assert.equal(script.runAt, "document_start");
  assert.equal(script.matchOriginAsFallback, true);
  assert.deepEqual(script.js, ["inject/disable-webauthn.js"]);
  assert.deepEqual(script.matches, ALL_HTTP_MATCHES);
  assert.ok(script.excludeMatches?.includes("https://id.home.arpa/*"));
  assert.ok(script.excludeMatches?.includes("https://*.github.com/*"));
  assert.ok(!script.excludeMatches?.includes("https://expired.com/*"));
});

test("Blacklist mode registers zero scripts when empty, and only listed sites when populated", () => {
  assert.deepEqual(
    buildContentScriptPlan({ ...DEFAULT_SETTINGS, mode: "blacklist", blacklist: [] }),
    [],
  );

  const now = 1_000_000;
  const plan = buildContentScriptPlan(
    {
      ...DEFAULT_SETTINGS,
      mode: "blacklist",
      blacklist: [{ host: "google.com", includeSubdomains: true }],
      tempAllows: [{ host: "mail.google.com", includeSubdomains: false, expiresAt: now + 60_000 }],
    },
    now,
  );

  assert.equal(plan.length, 1);
  const script = plan[0]!;
  assert.equal(script.matchOriginAsFallback, true);
  assert.ok(script.matches.includes("https://*.google.com/*"));
  assert.ok(script.excludeMatches?.includes("https://mail.google.com/*"));
});
