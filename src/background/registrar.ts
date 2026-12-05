import { dedupePatterns, ruleToMatchPatterns } from "../shared/domains.ts";
import type { Settings } from "../shared/types.ts";

export const ALL_HTTP_MATCHES = ["http://*/*", "https://*/*"];

export const SCRIPT_ID = "asknever-disable-webauthn" as const;

export interface PlannedContentScript {
  id: typeof SCRIPT_ID;
  matches: string[];
  excludeMatches?: string[];
  js: string[];
  runAt: "document_start";
  allFrames: true;
  matchOriginAsFallback?: true;
  world: "MAIN";
  persistAcrossSessions: true;
}

/**
 * Pure planner translating AskNever Settings into a single MAIN-world MV3 content script.
 * Sets matchOriginAsFallback: true to also cover about:blank / srcdoc child iframes.
 */
export function buildContentScriptPlan(
  settings: Settings,
  now = Date.now(),
): PlannedContentScript[] {
  if (!settings.enabled) return [];

  const activeTempPatterns = dedupePatterns(
    settings.tempAllows
      .filter((t) => Number.isFinite(t.expiresAt) && t.expiresAt > now)
      .flatMap((t) => ruleToMatchPatterns(t)),
  );

  if (settings.mode === "whitelist") {
    const excludeMatches = dedupePatterns([
      ...settings.whitelist.flatMap((r) => ruleToMatchPatterns(r)),
      ...activeTempPatterns,
    ]);

    return [
      {
        id: SCRIPT_ID,
        matches: [...ALL_HTTP_MATCHES],
        ...(excludeMatches.length > 0 ? { excludeMatches } : {}),
        js: ["inject/disable-webauthn.js"],
        runAt: "document_start",
        allFrames: true,
        matchOriginAsFallback: true,
        world: "MAIN",
        persistAcrossSessions: true,
      },
    ];
  }

  // Blacklist mode: inject ONLY into listed sites (zero bytes on every other site)
  const matches = dedupePatterns(
    settings.blacklist.flatMap((r) => ruleToMatchPatterns(r)),
  );
  if (matches.length === 0) return [];

  return [
    {
      id: SCRIPT_ID,
      matches,
      ...(activeTempPatterns.length > 0 ? { excludeMatches: activeTempPatterns } : {}),
      js: ["inject/disable-webauthn.js"],
      runAt: "document_start",
      allFrames: true,
      matchOriginAsFallback: true,
      world: "MAIN",
      persistAcrossSessions: true,
    },
  ];
}
