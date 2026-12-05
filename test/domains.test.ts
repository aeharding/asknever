import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateSiteDecision,
  parseDomainInput,
  ruleMatchesHost,
  ruleToMatchPatterns,
  suggestBaseDomain,
} from "../src/shared/domains.ts";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../src/shared/storage.ts";

test("parseDomainInput handles URLs, wildcards, ports, IDNs, IPv4, and rejects IPv6/garbage", () => {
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
  // Credentials stripped safely -> hostname is example.com, not "user"
  assert.deepEqual(parseDomainInput("user:pass@example.com", false), {
    host: "example.com",
    includeSubdomains: false,
  });
  // IDN normalized via URL punycode
  assert.deepEqual(parseDomainInput("münchen.de", true), {
    host: "xn--mnchen-3ya.de",
    includeSubdomains: true,
  });
  // Rejects IPv6, invalid IPv4 octets, garbage, and non-HTTP schemes
  assert.equal(parseDomainInput("[::1]:8080"), null);
  assert.equal(parseDomainInput("::1"), null);
  assert.equal(parseDomainInput("[bad!:host]"), null);
  assert.equal(parseDomainInput("999.999.999.999"), null);
  assert.equal(parseDomainInput("javascript:alert(1)"), null);
  assert.equal(parseDomainInput(""), null);
  assert.equal(parseDomainInput("not a domain!"), null);
  assert.equal(parseDomainInput("-bad-.com"), null);
});

test("sanitizeSettings preserves explicit wildcards and caps/clamps tempAllows", () => {
  const now = 1_000_000;
  const manyTemps = Array.from({ length: 150 }, (_, i) => ({
    host: `site${i}.example.com`,
    includeSubdomains: false,
    expiresAt: now + 999_999_999_999,
  }));
  const clean = sanitizeSettings(
    {
      mode: "whitelist",
      whitelist: [{ host: "*.google.com" }],
      tempAllows: [
        ...manyTemps,
        { host: "nan.example.com", includeSubdomains: false, expiresAt: Number.NaN },
      ],
    },
    now,
  );
  assert.deepEqual(clean.whitelist, [{ host: "google.com", includeSubdomains: true }]);
  assert.equal(clean.tempAllows.length, 100);
  assert.ok(clean.tempAllows.every((t) => t.expiresAt <= now + 24 * 60 * 60_000));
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

test("evaluateSiteDecision handles whitelist, blacklist, and temp allows", () => {
  const now = 1_000_000;
  const whitelistSettings = {
    ...DEFAULT_SETTINGS,
    mode: "whitelist" as const,
    whitelist: [{ host: "id.home.arpa", includeSubdomains: false }],
    tempAllows: [{ host: "github.com", includeSubdomains: true, expiresAt: now + 60_000 }],
  };

  assert.deepEqual(evaluateSiteDecision(whitelistSettings, "id.home.arpa", now), {
    action: "allow",
    reason: "whitelist",
  });
  assert.deepEqual(evaluateSiteDecision(whitelistSettings, "github.com", now), {
    action: "allow",
    reason: "temp-allow",
    expiresAt: now + 60_000,
  });
  assert.deepEqual(evaluateSiteDecision(whitelistSettings, "passkeys.io", now), {
    action: "block",
    reason: "default-block",
  });
  assert.deepEqual(evaluateSiteDecision(whitelistSettings, "github.com", now + 120_000), {
    action: "block",
    reason: "default-block",
  });

  const blacklistSettings = {
    ...DEFAULT_SETTINGS,
    mode: "blacklist" as const,
    blacklist: [{ host: "google.com", includeSubdomains: true }],
  };
  assert.deepEqual(evaluateSiteDecision(blacklistSettings, "example.com", now), {
    action: "allow",
    reason: "not-blacklisted",
  });
  assert.deepEqual(evaluateSiteDecision(blacklistSettings, "accounts.google.com", now), {
    action: "block",
    reason: "blacklist",
  });
});
