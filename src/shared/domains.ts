import type { DomainRule, Settings, SiteDecision } from "./types.ts";

const MULTI_PART_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "ne.jp",
  "or.jp",
  "com.br",
  "com.mx",
  "co.in",
  "com.sg",
  "com.hk",
  "co.za",
  "co.kr",
  "com.tw",
  "home.arpa",
]);

export function isValidIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return false;
    const n = Number(part);
    if (n < 0 || n > 255) return false;
  }
  return true;
}

export function isIpLiteral(host: string): boolean {
  return isValidIpv4(host) || host.includes(":");
}

export function isLocalOnlyHost(host: string): boolean {
  return host === "localhost" || isIpLiteral(host) || !host.includes(".");
}

/**
 * Normalizes a user-entered domain, wildcard, IDN, or full URL into a DomainRule.
 * Uses URL parsing so ports, credentials (`user:pass@`), paths, and IDN punycode
 * are handled uniformly. Rejects IPv6 literals (invalid in Firefox match patterns)
 * and malformed IPv4 addresses (e.g. 999.999.999.999).
 */
export function parseDomainInput(raw: string, defaultIncludeSubdomains = true): DomainRule | null {
  let s = raw.trim();
  if (!s || /\s/.test(s)) return null;

  let explicitWildcard = false;
  if (s.startsWith("*.")) {
    explicitWildcard = true;
    s = s.slice(2);
    if (!s || s.includes("://")) return null;
  }

  let hostname: string;
  try {
    const url = s.includes("://") ? new URL(s) : new URL(`https://${s}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    hostname = url.hostname.toLowerCase();
  } catch {
    return null;
  }

  // Strip trailing dot (FQDN)
  hostname = hostname.replace(/\.+$/, "");
  if (!hostname || hostname.length > 253) return null;

  // Reject IPv6 literals (not supported in Firefox MV3 match patterns)
  if (hostname.includes(":") || hostname.startsWith("[")) return null;

  // If all-numeric dotted form, require strict valid IPv4 (0..255 per octet)
  if (/^[0-9.]+$/.test(hostname)) {
    if (!isValidIpv4(hostname)) return null;
  } else {
    const labels = hostname.split(".");
    for (const label of labels) {
      if (!label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) {
        return null;
      }
    }
  }

  const includeSubdomains = isLocalOnlyHost(hostname)
    ? false
    : explicitWildcard || defaultIncludeSubdomains;

  return { host: hostname, includeSubdomains };
}

export function suggestBaseDomain(host: string): string | null {
  const clean = host.trim().toLowerCase().replace(/\.+$/, "");
  if (!clean || isLocalOnlyHost(clean)) return null;
  const parts = clean.split(".");
  if (parts.length <= 2) return null;

  const lastTwo = parts.slice(-2).join(".");
  if (MULTI_PART_SUFFIXES.has(lastTwo)) {
    if (parts.length <= 3) return null;
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

export function extractHostnameFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const h = parsed.hostname.toLowerCase().replace(/\.+$/, "");
    if (!h || h.includes(":") || h.startsWith("[")) return null;
    return h;
  } catch {
    return null;
  }
}

export function ruleMatchesHost(rule: { host: string; includeSubdomains: boolean }, host: string): boolean {
  const h = host.toLowerCase().replace(/\.+$/, "");
  const r = rule.host.toLowerCase().replace(/\.+$/, "");
  if (h === r) return true;
  if (rule.includeSubdomains && !isLocalOnlyHost(r)) {
    return h.endsWith("." + r);
  }
  return false;
}

export function ruleToMatchPatterns(rule: { host: string; includeSubdomains: boolean }): string[] {
  const host = rule.host.toLowerCase().replace(/\.+$/, "");
  if (!host || host.includes(":") || host.startsWith("[")) return [];
  const patterns = [`http://${host}/*`, `https://${host}/*`];
  if (rule.includeSubdomains && !isLocalOnlyHost(host)) {
    patterns.push(`http://*.${host}/*`, `https://*.${host}/*`);
  }
  return patterns;
}

export function dedupePatterns(patterns: string[]): string[] {
  return Array.from(new Set(patterns));
}

export function formatRuleLabel(rule: { host: string; includeSubdomains: boolean }): string {
  return rule.includeSubdomains && !isLocalOnlyHost(rule.host) ? `*.${rule.host}` : rule.host;
}

export function evaluateSiteDecision(
  settings: Settings,
  host: string,
  now = Date.now(),
): SiteDecision {
  if (!settings.enabled) {
    return { action: "allow", reason: "disabled" };
  }

  const activeTemp = settings.tempAllows.find(
    (t) => Number.isFinite(t.expiresAt) && t.expiresAt > now && ruleMatchesHost(t, host),
  );
  if (activeTemp) {
    return { action: "allow", reason: "temp-allow", expiresAt: activeTemp.expiresAt };
  }

  if (settings.mode === "whitelist") {
    if (settings.whitelist.some((r) => ruleMatchesHost(r, host))) {
      return { action: "allow", reason: "whitelist" };
    }
    return { action: "block", reason: "default-block" };
  }

  if (settings.blacklist.some((r) => ruleMatchesHost(r, host))) {
    return { action: "block", reason: "blacklist" };
  }
  return { action: "allow", reason: "not-blacklisted" };
}
