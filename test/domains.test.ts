import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateSiteDecision,
  parseDomainInput,
  ruleMatchesHost,
  ruleToMatchPatterns,
  suggestBaseDomain,
} from "../src/shared/domains.ts";
import { DEFAULT_SETTINGS } from "../src/shared/storage.ts";

test("parseDomainInput handles URLs, wildcards, ports, IPs, and rejects garbage", () => {
  assert.deepEqual(parseDomainInput("https://Accounts.Google.com:443/v3/signin?foo=1", false), {
    host: "accounts.google.com",
    includeSubdomains: false,
  });
  assert.deepEqual(parseDomainInput("*.github.com", false), {
    host: "github.com",
    includeSubdomains: true,
  });
  assert.deepEqual(parseDomainInput("localhost:8080", true), {
    host: "localhost",
    includeSubdomains: false,
  });
  assert.deepEqual(parseDomainInput("10.94.12.10", true), {
    host: "10.94.12.10",
    includeSubdomains: false,
  });
  assert.equal(parseDomainInput(""), null);
  assert.equal(parseDomainInput("not a domain!"), null);
  assert.equal(parseDomainInput("-bad-.com"), null);
});

test("suggestBaseDomain handles subdomains and multi-part TLDs cleanly", () => {
  assert.equal(suggestBaseDomain("accounts.google.com"), "google.com");
  assert.equal(suggestBaseDomain("google.com"), null);
  assert.equal(suggestBaseDomain("login.bank.co.uk"), "bank.co.uk");
  assert.equal(suggestBaseDomain("id.home.arpa"), null);
  assert.equal(suggestBaseDomain("sub.nas.home.arpa"), "nas.home.arpa");
  assert.equal(suggestBaseDomain("10.94.12.10"), null);
  assert.equal(suggestBaseDomain("localhost"), null);
});

test("ruleMatchesHost and ruleToMatchPatterns respect wildcard boundaries", () => {
  const wild = { host: "google.com", includeSubdomains: true };
  assert.equal(ruleMatchesHost(wild, "google.com"), true);
  assert.equal(ruleMatchesHost(wild, "accounts.google.com"), true);
  assert.equal(ruleMatchesHost(wild, "evilgoogle.com"), false);
  assert.deepEqual(ruleToMatchPatterns(wild), [
    "http://google.com/*",
    "https://google.com/*",
    "http://*.google.com/*",
    "https://*.google.com/*",
  ]);

  const exact = { host: "id.home.arpa", includeSubdomains: false };
  assert.equal(ruleMatchesHost(exact, "id.home.arpa"), true);
  assert.equal(ruleMatchesHost(exact, "sub.id.home.arpa"), false);
  assert.deepEqual(ruleToMatchPatterns(exact), [
    "http://id.home.arpa/*",
    "https://id.home.arpa/*",
  ]);
});

test("evaluateSiteDecision handles whitelist, blacklist, overrides, and temp allows", () => {
  const now = 1_000_000;
  const whitelistSettings = {
    ...DEFAULT_SETTINGS,
    mode: "whitelist" as const,
    defaultLevel: "quiet" as const,
    whitelist: [{ host: "id.home.arpa", includeSubdomains: false }],
    siteLevels: [{ host: "google.com", includeSubdomains: true, level: "strict" as const }],
    tempAllows: [{ host: "github.com", includeSubdomains: true, expiresAt: now + 60_000 }],
  };

  assert.deepEqual(evaluateSiteDecision(whitelistSettings, "id.home.arpa", now), {
    action: "allow",
    reason: "whitelist",
  });
  assert.deepEqual(evaluateSiteDecision(whitelistSettings, "accounts.google.com", now), {
    action: "silence",
    level: "strict",
    reason: "site-override",
  });
  assert.deepEqual(evaluateSiteDecision(whitelistSettings, "github.com", now), {
    action: "allow",
    reason: "temp-allow",
    expiresAt: now + 60_000,
  });
  assert.deepEqual(evaluateSiteDecision(whitelistSettings, "example.com", now), {
    action: "silence",
    level: "quiet",
    reason: "default-quiet",
  });

  // Expired temp allow reverts to silence
  assert.deepEqual(evaluateSiteDecision(whitelistSettings, "github.com", now + 120_000), {
    action: "silence",
    level: "quiet",
    reason: "default-quiet",
  });

  // Blacklist mode
  const blacklistSettings = {
    ...DEFAULT_SETTINGS,
    mode: "blacklist" as const,
    blacklist: [
      { host: "google.com", includeSubdomains: true, level: "quiet" as const },
      { host: "accounts.google.com", includeSubdomains: false, level: "strict" as const },
    ],
  };
  assert.deepEqual(evaluateSiteDecision(blacklistSettings, "example.com", now), {
    action: "allow",
    reason: "not-blacklisted",
  });
  assert.deepEqual(evaluateSiteDecision(blacklistSettings, "mail.google.com", now), {
    action: "silence",
    level: "quiet",
    reason: "blacklist",
  });
  assert.deepEqual(evaluateSiteDecision(blacklistSettings, "accounts.google.com", now), {
    action: "silence",
    level: "strict",
    reason: "blacklist",
  });
});
