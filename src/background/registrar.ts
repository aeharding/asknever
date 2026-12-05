import { dedupePatterns, ruleToMatchPatterns } from "../shared/domains.ts";
import type { Settings } from "../shared/types.ts";

export const ALL_HTTP_MATCHES = ["http://*/*", "https://*/*"];

export const SCRIPT_IDS = [
  "asknever-quiet",
  "asknever-strict",
  "asknever-bridge",
] as const;

export interface PlannedContentScript {
  id: (typeof SCRIPT_IDS)[number];
  matches: string[];
  excludeMatches?: string[];
  js: string[];
  runAt: "document_start";
  allFrames: true;
  world: "MAIN" | "ISOLATED";
  persistAcrossSessions: true;
}

/**
 * Pure planner translating AskNever Settings into MV3 scripting.registerContentScripts entries.
 * Works identically across Chrome 102+, Firefox 128+, and Safari 18+.
 */
export function buildContentScriptPlan(
  settings: Settings,
  now = Date.now(),
): PlannedContentScript[] {
  if (!settings.enabled) return [];

  const activeTempPatterns = dedupePatterns(
    settings.tempAllows
      .filter((t) => t.expiresAt > now)
      .flatMap((t) => ruleToMatchPatterns(t)),
  );

  const plan: PlannedContentScript[] = [];

  if (settings.mode === "whitelist") {
    const allowedPatterns = dedupePatterns([
      ...settings.whitelist.flatMap((r) => ruleToMatchPatterns(r)),
      ...activeTempPatterns,
    ]);

    const oppositeLevel = settings.defaultLevel === "quiet" ? "strict" : "quiet";
    const overridePatterns = dedupePatterns(
      settings.siteLevels
        .filter((r) => r.level === oppositeLevel)
        .flatMap((r) => ruleToMatchPatterns(r)),
    );

    const defaultExcludes = dedupePatterns([...allowedPatterns, ...overridePatterns]);
    plan.push({
      id: settings.defaultLevel === "quiet" ? "asknever-quiet" : "asknever-strict",
      matches: [...ALL_HTTP_MATCHES],
      ...(defaultExcludes.length > 0 ? { excludeMatches: defaultExcludes } : {}),
      js: [settings.defaultLevel === "quiet" ? "inject/quiet.js" : "inject/strict.js"],
      runAt: "document_start",
      allFrames: true,
      world: "MAIN",
      persistAcrossSessions: true,
    });

    if (overridePatterns.length > 0) {
      plan.push({
        id: oppositeLevel === "quiet" ? "asknever-quiet" : "asknever-strict",
        matches: overridePatterns,
        ...(allowedPatterns.length > 0 ? { excludeMatches: allowedPatterns } : {}),
        js: [oppositeLevel === "quiet" ? "inject/quiet.js" : "inject/strict.js"],
        runAt: "document_start",
        allFrames: true,
        world: "MAIN",
        persistAcrossSessions: true,
      });
    }

    plan.push({
      id: "asknever-bridge",
      matches: [...ALL_HTTP_MATCHES],
      ...(allowedPatterns.length > 0 ? { excludeMatches: allowedPatterns } : {}),
      js: ["inject/bridge.js"],
      runAt: "document_start",
      allFrames: true,
      world: "ISOLATED",
      persistAcrossSessions: true,
    });

    return plan;
  }

  // Blacklist mode: inject ONLY into explicitly listed sites (zero bytes on every other site!)
  const strictPatterns = dedupePatterns(
    settings.blacklist
      .filter((r) => (r.level ?? settings.defaultLevel) === "strict")
      .flatMap((r) => ruleToMatchPatterns(r)),
  );
  const quietPatterns = dedupePatterns(
    settings.blacklist
      .filter((r) => (r.level ?? settings.defaultLevel) === "quiet")
      .flatMap((r) => ruleToMatchPatterns(r)),
  );

  if (quietPatterns.length > 0) {
    const quietExcludes = dedupePatterns([...activeTempPatterns, ...strictPatterns]);
    plan.push({
      id: "asknever-quiet",
      matches: quietPatterns,
      ...(quietExcludes.length > 0 ? { excludeMatches: quietExcludes } : {}),
      js: ["inject/quiet.js"],
      runAt: "document_start",
      allFrames: true,
      world: "MAIN",
      persistAcrossSessions: true,
    });
  }

  if (strictPatterns.length > 0) {
    plan.push({
      id: "asknever-strict",
      matches: strictPatterns,
      ...(activeTempPatterns.length > 0 ? { excludeMatches: activeTempPatterns } : {}),
      js: ["inject/strict.js"],
      runAt: "document_start",
      allFrames: true,
      world: "MAIN",
      persistAcrossSessions: true,
    });
  }

  const allBlockedPatterns = dedupePatterns([...quietPatterns, ...strictPatterns]);
  if (allBlockedPatterns.length > 0) {
    plan.push({
      id: "asknever-bridge",
      matches: allBlockedPatterns,
      ...(activeTempPatterns.length > 0 ? { excludeMatches: activeTempPatterns } : {}),
      js: ["inject/bridge.js"],
      runAt: "document_start",
      allFrames: true,
      world: "ISOLATED",
      persistAcrossSessions: true,
    });
  }

  return plan;
}
