import { ext } from "./browser.ts";
import { parseDomainInput } from "./domains.ts";
import type { ApiLevel, DomainRule, ListMode, Settings, TempAllow } from "./types.ts";

export const STORAGE_KEY = "asknever_settings_v1";

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  mode: "whitelist",
  defaultLevel: "quiet",
  whitelist: [],
  blacklist: [],
  siteLevels: [],
  tempAllows: [],
};

function sanitizeLevel(val: unknown): ApiLevel | undefined {
  return val === "quiet" || val === "strict" ? val : undefined;
}

function sanitizeRules(raw: unknown): DomainRule[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DomainRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.host !== "string") continue;
    const parsed = parseDomainInput(rec.host, Boolean(rec.includeSubdomains));
    if (!parsed) continue;
    const includeSubdomains = parsed.includeSubdomains && Boolean(rec.includeSubdomains);
    const key = `${parsed.host}|${includeSubdomains ? "1" : "0"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const level = sanitizeLevel(rec.level);
    out.push(level ? { host: parsed.host, includeSubdomains, level } : { host: parsed.host, includeSubdomains });
  }
  return out;
}

function sanitizeTempAllows(raw: unknown, now = Date.now()): TempAllow[] {
  if (!Array.isArray(raw)) return [];
  const out: TempAllow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.host !== "string" || typeof rec.expiresAt !== "number") continue;
    if (rec.expiresAt <= now) continue;
    const parsed = parseDomainInput(rec.host, Boolean(rec.includeSubdomains));
    if (!parsed) continue;
    out.push({
      host: parsed.host,
      includeSubdomains: parsed.includeSubdomains && Boolean(rec.includeSubdomains),
      expiresAt: rec.expiresAt,
    });
  }
  return out;
}

export function sanitizeSettings(raw: unknown, now = Date.now()): Settings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_SETTINGS, whitelist: [], blacklist: [], siteLevels: [], tempAllows: [] };
  }
  const r = raw as Record<string, unknown>;
  const mode: ListMode = r.mode === "blacklist" ? "blacklist" : "whitelist";
  const defaultLevel: ApiLevel = r.defaultLevel === "strict" ? "strict" : "quiet";
  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : true,
    mode,
    defaultLevel,
    whitelist: sanitizeRules(r.whitelist),
    blacklist: sanitizeRules(r.blacklist),
    siteLevels: sanitizeRules(r.siteLevels),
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
