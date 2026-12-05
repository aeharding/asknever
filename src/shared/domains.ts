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

export function isIpLiteral(host: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  if (host.includes(":")) return true;
  return false;
}

export function isLocalOnlyHost(host: string): boolean {
  return host === "localhost" || isIpLiteral(host) || !host.includes(".");
}

/**
 * Normalizes a user-entered domain, wildcard, or full URL into a DomainRule.
 */
export function parseDomainInput(raw: string, defaultIncludeSubdomains = true): DomainRule | null {
  let s = raw.trim().toLowerCase();
  if (!s) return null;

  let explicitWildcard = false;
  if (s.startsWith("*.")) {
    explicitWildcard = true;
    s = s.slice(2);
  }

  if (s.includes("://")) {
    try {
      const u = new URL(s);
      s = u.hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    s = s.split("/")[0]?.split("?")[0]?.split("#")[0] ?? "";
    if (!s.startsWith("[") && s.includes(":")) {
      s = s.split(":")[0] ?? "";
    }
  }

  s = s.replace(/\.+$/, "");
  if (!s || s.length > 253) return null;

  if (!isIpLiteral(s)) {
    const labels = s.split(".");
    for (const label of labels) {
      if (!label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) {
        return null;
      }
    }
  }

  const includeSubdomains = isLocalOnlyHost(s)
    ? false
    : explicitWildcard || defaultIncludeSubdomains;

  return { host: s, includeSubdomains };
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
    return parsed.hostname.toLowerCase().replace(/\.+$/, "") || null;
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
  if (!host) return [];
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
    (t) => t.expiresAt > now && ruleMatchesHost(t, host),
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
