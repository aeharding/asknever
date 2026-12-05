import { ext } from "../shared/browser.ts";
import { loadSettings, saveSettings, STORAGE_KEY } from "../shared/storage.ts";
import type { Settings } from "../shared/types.ts";
import { buildContentScriptPlan, SCRIPT_ID } from "./registrar.ts";

const ALARM_TEMP_ALLOW = "asknever-temp-allow-expiry";
const LEGACY_SCRIPT_IDS = ["asknever-quiet", "asknever-strict", "asknever-bridge", SCRIPT_ID];

let syncChain: Promise<void> = Promise.resolve();

async function scheduleNextTempAllowAlarm(settings: Settings): Promise<void> {
  const now = Date.now();
  const futureExpiries = settings.tempAllows
    .map((t) => t.expiresAt)
    .filter((ts) => ts > now)
    .sort((a, b) => a - b);

  await ext.alarms.clear(ALARM_TEMP_ALLOW).catch(() => false);
  const next = futureExpiries[0];
  if (next !== undefined) {
    await ext.alarms.create(ALARM_TEMP_ALLOW, { when: Math.max(next, now + 1000) });
  }
}

async function applyScriptPlan(settings: Settings): Promise<void> {
  const existing = await ext.scripting
    .getRegisteredContentScripts({ ids: LEGACY_SCRIPT_IDS })
    .catch(() => []);

  if (existing.length > 0) {
    await ext.scripting
      .unregisterContentScripts({ ids: existing.map((s: { id: string }) => s.id) })
      .catch(() => {});
  }

  const plan = buildContentScriptPlan(settings, Date.now());
  if (plan.length > 0) {
    await ext.scripting.registerContentScripts(plan);
  }
}

function syncAll(explicitSettings?: Settings): Promise<void> {
  syncChain = syncChain
    .then(async () => {
      const settings = explicitSettings ?? (await loadSettings());
      await applyScriptPlan(settings);
      await scheduleNextTempAllowAlarm(settings);
    })
    .catch((err) => {
      console.error("AskNever sync error:", err);
    });
  return syncChain;
}

ext.runtime.onInstalled.addListener(() => {
  void syncAll();
});

ext.runtime.onStartup.addListener(() => {
  void syncAll();
});

ext.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[STORAGE_KEY]) {
    void syncAll();
  }
});

ext.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_TEMP_ALLOW) {
    void (async () => {
      const current = await loadSettings();
      await saveSettings(current);
      await syncAll(current);
    })();
  }
});

ext.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "GET_SETTINGS") {
    void loadSettings().then((settings) => sendResponse({ settings }));
    return true;
  }

  if (msg.type === "SAVE_AND_SYNC") {
    void (async () => {
      const saved = await saveSettings(msg.settings as Settings);
      await syncAll(saved);
      sendResponse({ ok: true, settings: saved });
    })();
    return true;
  }

  if (msg.type === "SYNC") {
    void syncAll().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "TEMP_ALLOW") {
    void (async () => {
      const host = String(msg.host ?? "");
      const includeSubdomains = Boolean(msg.includeSubdomains);
      const minutes = Math.max(1, Math.min(120, Number(msg.minutes ?? 10)));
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
      await syncAll(saved);
      sendResponse({ ok: true, settings: saved });
    })();
    return true;
  }
});

void syncAll();
