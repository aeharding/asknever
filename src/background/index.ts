import { ext } from "../shared/browser.ts";
import { loadSettings, saveSettings, STORAGE_KEY } from "../shared/storage.ts";
import type { ApiLevel, Settings, TabInterceptState } from "../shared/types.ts";
import { buildContentScriptPlan, SCRIPT_IDS } from "./registrar.ts";

const ALARM_TEMP_ALLOW = "asknever-temp-allow-expiry";
const tabStats = new Map<number, TabInterceptState>();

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
    // Schedule at exact expiry (at least 1s in the future)
    await ext.alarms.create(ALARM_TEMP_ALLOW, { when: Math.max(next, now + 1000) });
  }
}

async function applyScriptPlan(settings: Settings): Promise<void> {
  const existing = await ext.scripting
    .getRegisteredContentScripts({ ids: [...SCRIPT_IDS] })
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

async function updateTabBadge(tabId: number): Promise<void> {
  const state = tabStats.get(tabId);
  const count = state?.count ?? 0;
  const text = count > 0 ? (count > 99 ? "99+" : String(count)) : "";
  await ext.action.setBadgeText({ tabId, text }).catch(() => {});
  if (count > 0) {
    const color = state?.lastLevel === "strict" ? "#be123c" : "#e11d48";
    await ext.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
    if (ext.action.setBadgeTextColor) {
      await ext.action.setBadgeTextColor({ tabId, color: "#ffffff" }).catch(() => {});
    }
  }
}

// Lifecycle hooks (Chrome SW, Firefox event page, Safari non-persistent background)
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
      // Saving prunes expired tempAllows automatically and triggers syncAll
      const current = await loadSettings();
      await saveSettings(current);
      await syncAll(current);
    })();
  }
});

// Clear per-tab badge counter when a tab navigates or closes
ext.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    tabStats.delete(tabId);
    void updateTabBadge(tabId);
  }
});

ext.tabs.onRemoved.addListener((tabId) => {
  tabStats.delete(tabId);
});

// Messaging between bridge, popup, and options
ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "INTERCEPT") {
    const tabId: number | undefined = sender?.tab?.id;
    if (typeof tabId === "number" && typeof msg.api === "string") {
      const existing = tabStats.get(tabId) ?? { count: 0, apis: {}, lastLevel: null };
      existing.count = Math.min(existing.count + 1, 999);
      existing.apis[msg.api] = (existing.apis[msg.api] ?? 0) + 1;
      existing.lastLevel = msg.level === "strict" ? "strict" : "quiet";
      tabStats.set(tabId, existing);
      void updateTabBadge(tabId);
    }
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === "GET_TAB_STATE") {
    const tabId: number | undefined = msg.tabId;
    const state = typeof tabId === "number" ? tabStats.get(tabId) ?? null : null;
    void loadSettings().then((settings) => {
      sendResponse({ settings, tabState: state });
    });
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

  if (msg.type === "SET_SITE_LEVEL") {
    void (async () => {
      const host = String(msg.host ?? "");
      const includeSubdomains = Boolean(msg.includeSubdomains);
      const level: ApiLevel = msg.level === "strict" ? "strict" : "quiet";
      const settings = await loadSettings();

      if (settings.mode === "whitelist") {
        const rest = settings.siteLevels.filter((r) => r.host !== host);
        if (level !== settings.defaultLevel) {
          rest.push({ host, includeSubdomains, level });
        }
        const saved = await saveSettings({ ...settings, siteLevels: rest });
        await syncAll(saved);
        sendResponse({ ok: true, settings: saved });
      } else {
        const rest = settings.blacklist.filter((r) => r.host !== host);
        rest.push({ host, includeSubdomains, level });
        const saved = await saveSettings({ ...settings, blacklist: rest });
        await syncAll(saved);
        sendResponse({ ok: true, settings: saved });
      }
    })();
    return true;
  }
});

// Ensure registrations are present whenever the worker spins up
void syncAll();
