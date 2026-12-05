import { ext } from "./browser.ts";
import { parseDomainInput } from "./domains.ts";
import type { DomainRule, ListMode, Settings, TempAllow } from "./types.ts";

export const STORAGE_KEY = "asknever_settings_v1";

const MAX_RULES = 500;
const MAX_TEMP_ALLOWS = 100;
const MAX_TEMP_ALLOW_MS = 24 * 60 * 60_000;

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  mode: "whitelist",
  whitelist: [],
  blacklist: [],
  tempAllows: [],
};

function sanitizeRules(raw: unknown): DomainRule[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DomainRule[] = [];
  for (const item of raw) {
    if (out.length >= MAX_RULES) break;
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.host !== "string") continue;
    const parsed = parseDomainInput(rec.host, Boolean(rec.includeSubdomains));
    if (!parsed) continue;
    const key = `${parsed.host}|${parsed.includeSubdomains ? "1" : "0"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ host: parsed.host, includeSubdomains: parsed.includeSubdomains });
  }
  return out;
}

function sanitizeTempAllows(raw: unknown, now = Date.now()): TempAllow[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: TempAllow[] = [];
  const maxExpiry = now + MAX_TEMP_ALLOW_MS;
  for (const item of raw) {
    if (out.length >= MAX_TEMP_ALLOWS) break;
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.host !== "string" || typeof rec.expiresAt !== "number") continue;
    if (!Number.isFinite(rec.expiresAt) || rec.expiresAt <= now) continue;
    const parsed = parseDomainInput(rec.host, Boolean(rec.includeSubdomains));
    if (!parsed) continue;
    const key = `${parsed.host}|${parsed.includeSubdomains ? "1" : "0"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      host: parsed.host,
      includeSubdomains: parsed.includeSubdomains,
      expiresAt: Math.min(rec.expiresAt, maxExpiry),
    });
  }
  return out;
}

export function sanitizeSettings(raw: unknown, now = Date.now()): Settings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_SETTINGS, whitelist: [], blacklist: [], tempAllows: [] };
  }
  const r = raw as Record<string, unknown>;
  const mode: ListMode = r.mode === "blacklist" ? "blacklist" : "whitelist";
  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : true,
    mode,
    whitelist: sanitizeRules(r.whitelist),
    blacklist: sanitizeRules(r.blacklist),
    tempAllows: sanitizeTempAllows(r.tempAllows, now),
  };
}

export async function loadSettings(): Promise<Settings> {
  const data = await ext.storage.local.get(STORAGE_KEY);
  return sanitizeSettings(data[STORAGE_KEY]);
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  const clean = sanitizeSettings(settings);
  await ext.storage.local.set({ [STORAGE_KEY]: clean });
  return clean;
}
