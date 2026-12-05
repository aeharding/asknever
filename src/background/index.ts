import { ext } from "../shared/browser.ts";
import { loadSettings, saveSettings, STORAGE_KEY } from "../shared/storage.ts";
import type { Settings } from "../shared/types.ts";
import { buildContentScriptPlan, type PlannedContentScript, SCRIPT_ID } from "./registrar.ts";

const ALARM_TEMP_ALLOW = "asknever-temp-allow-expiry";
const LEGACY_SCRIPT_IDS = ["asknever-quiet", "asknever-strict", "asknever-bridge", SCRIPT_ID];

let opChain: Promise<unknown> = Promise.resolve();

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = opChain.then(fn, fn);
  opChain = next.catch(() => {});
  return next;
}

async function scheduleNextTempAllowAlarm(settings: Settings): Promise<void> {
  const now = Date.now();
  const futureExpiries = settings.tempAllows
    .map((t) => t.expiresAt)
    .filter((ts) => Number.isFinite(ts) && ts > now)
    .sort((a, b) => a - b);

  await Promise.resolve(ext.alarms.clear(ALARM_TEMP_ALLOW)).catch(() => false);
  const next = futureExpiries[0];
  if (next !== undefined) {
    await Promise.resolve(
      ext.alarms.create(ALARM_TEMP_ALLOW, { when: Math.max(next, now + 1000) }),
    ).catch(() => {});
  }
}

async function registerWithFallback(plan: PlannedContentScript[]): Promise<void> {
  try {
    await ext.scripting.registerContentScripts(plan);
  } catch (firstErr) {
    // Some browsers (e.g. older Chromium 111-118 or Safari) may reject matchOriginAsFallback
    const fallbackPlan = plan.map(({ matchOriginAsFallback: _omit, ...rest }) => rest);
    try {
      await ext.scripting.registerContentScripts(fallbackPlan);
    } catch {
      throw firstErr;
    }
  }
}

async function applyScriptPlan(settings: Settings): Promise<void> {
  const plan = buildContentScriptPlan(settings, Date.now());
  const existing = await ext.scripting
    .getRegisteredContentScripts({ ids: LEGACY_SCRIPT_IDS })
    .catch(() => []);

  if (existing.length > 0) {
    await ext.scripting
      .unregisterContentScripts({ ids: existing.map((s: { id: string }) => s.id) })
      .catch(() => {});
  }

  if (plan.length > 0) {
    await registerWithFallback(plan);
  }
}

function syncFromStorage(): Promise<Settings> {
  return enqueue(async () => {
    const settings = await loadSettings();
    await applyScriptPlan(settings);
    await scheduleNextTempAllowAlarm(settings);
    return settings;
  });
}

ext.runtime.onInstalled.addListener(() => {
  void syncFromStorage().catch((err) => console.error("AskNever install sync error:", err));
});

ext.runtime.onStartup.addListener(() => {
  void syncFromStorage().catch((err) => console.error("AskNever startup sync error:", err));
});

ext.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[STORAGE_KEY]) {
    void syncFromStorage().catch((err) => console.error("AskNever storage sync error:", err));
  }
});

ext.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_TEMP_ALLOW) {
    void enqueue(async () => {
      const current = await loadSettings();
      const saved = await saveSettings(current);
      await applyScriptPlan(saved);
      await scheduleNextTempAllowAlarm(saved);
    }).catch((err) => console.error("AskNever alarm sync error:", err));
  }
});

ext.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "GET_SETTINGS") {
    void enqueue(async () => {
      const settings = await loadSettings();
      return settings;
    })
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === "SAVE_AND_SYNC") {
    void enqueue(async () => {
      const saved = await saveSettings(msg.settings as Settings);
      await applyScriptPlan(saved);
      await scheduleNextTempAllowAlarm(saved);
      return saved;
    })
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === "TEMP_ALLOW") {
    void enqueue(async () => {
      const host = String(msg.host ?? "");
      const includeSubdomains = Boolean(msg.includeSubdomains);
      const rawMinutes = Number(msg.minutes);
      const minutes = Number.isFinite(rawMinutes) ? Math.max(1, Math.min(120, rawMinutes)) : 10;
      const settings = await loadSettings();
      const filtered = settings.tempAllows.filter(
        (t) => !(t.host === host && t.includeSubdomains === includeSubdomains),
      );
      filtered.push({
        host,
        includeSubdomains,
        expiresAt: Date.now() + minutes * 60_000,
      });
      const saved = await saveSettings({ ...settings, tempAllows: filtered });
      await applyScriptPlan(saved);
      await scheduleNextTempAllowAlarm(saved);
      return saved;
    })
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
});

// Ensure registrations are present whenever the worker spins up
void syncFromStorage().catch((err) => console.error("AskNever startup sync error:", err));
