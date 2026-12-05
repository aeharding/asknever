import { ext } from "../shared/browser.ts";
import {
  evaluateSiteDecision,
  extractHostnameFromUrl,
  isLocalOnlyHost,
  ruleMatchesHost,
  suggestBaseDomain,
} from "../shared/domains.ts";
import type { ApiLevel, Settings, TabInterceptState } from "../shared/types.ts";

let currentSettings: Settings | null = null;
let currentTabId: number | null = null;
let currentHost: string | null = null;
let currentBase: string | null = null;
let useBaseScope = true;
let currentTabState: TabInterceptState | null = null;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

function activeScope(): { host: string; includeSubdomains: boolean } | null {
  if (!currentHost) return null;
  if (useBaseScope && currentBase) {
    return { host: currentBase, includeSubdomains: true };
  }
  return { host: currentHost, includeSubdomains: !isLocalOnlyHost(currentHost) && !currentBase };
}

function formatRemaining(expiresAt: number): string {
  const mins = Math.max(1, Math.ceil((expiresAt - Date.now()) / 60_000));
  return `${mins}m left`;
}

function render(): void {
  if (!currentSettings) return;
  const s = currentSettings;

  byId<HTMLInputElement>("master-toggle").checked = s.enabled;
  byId("mode-whitelist").classList.toggle("active", s.mode === "whitelist");
  byId("mode-blacklist").classList.toggle("active", s.mode === "blacklist");

  const siteCard = byId("site-card");
  const nonHttpCard = byId("non-http-card");

  if (!currentHost) {
    siteCard.classList.add("hidden");
    nonHttpCard.classList.remove("hidden");
  } else {
    siteCard.classList.remove("hidden");
    nonHttpCard.classList.add("hidden");

    const decision = evaluateSiteDecision(s, currentHost);
    byId("site-host").textContent = currentHost;

    const badge = byId("site-badge");
    badge.className = "pill";
    if (!s.enabled) {
      badge.textContent = "Paused";
      badge.classList.add("paused");
    } else if (decision.action === "allow") {
      badge.classList.add("allowed");
      if (decision.reason === "temp-allow" && decision.expiresAt) {
        badge.textContent = `Allowed · ${formatRemaining(decision.expiresAt)}`;
      } else if (decision.reason === "whitelist") {
        badge.textContent = "Whitelisted";
      } else {
        badge.textContent = "Allowed";
      }
    } else {
      badge.classList.add(decision.level);
      badge.textContent = decision.level === "strict" ? "Silenced · Strict" : "Silenced · Quiet";
    }

    // Scope selector when on a subdomain (e.g. accounts.google.com vs *.google.com)
    const scopeRow = byId("scope-row");
    if (currentBase) {
      scopeRow.classList.remove("hidden");
      const exactBtn = byId("scope-exact");
      const baseBtn = byId("scope-base");
      exactBtn.textContent = currentHost;
      baseBtn.textContent = `*.${currentBase}`;
      exactBtn.classList.toggle("active", !useBaseScope);
      baseBtn.classList.toggle("active", useBaseScope);
    } else {
      scopeRow.classList.add("hidden");
    }

    const scope = activeScope()!;
    const scopeLabel = scope.includeSubdomains ? `*.${scope.host}` : scope.host;
    const primaryBtn = byId("primary-btn");
    const tempBtn = byId("temp-btn");
    const levelRow = byId("level-row");

    if (s.mode === "whitelist") {
      const isWhitelisted = s.whitelist.some((r) => ruleMatchesHost(r, currentHost!));
      primaryBtn.textContent = isWhitelisted
        ? `Remove ${scopeLabel} from Whitelist`
        : `Allow ${scopeLabel}`;
    } else {
      const isBlacklisted = s.blacklist.some((r) => ruleMatchesHost(r, currentHost!));
      primaryBtn.textContent = isBlacklisted
        ? `Remove ${scopeLabel} from Blacklist`
        : `Silence ${scopeLabel}`;
    }

    if (decision.action === "allow" && decision.reason === "temp-allow") {
      tempBtn.textContent = "End Temp Allow";
      tempBtn.classList.remove("hidden");
    } else if (decision.action === "silence") {
      tempBtn.textContent = "Allow 10m";
      tempBtn.classList.remove("hidden");
    } else {
      tempBtn.classList.add("hidden");
    }

    if (decision.action === "silence") {
      levelRow.classList.remove("hidden");
      byId("level-quiet").classList.toggle("active", decision.level === "quiet");
      byId("level-strict").classList.toggle("active", decision.level === "strict");
    } else {
      levelRow.classList.add("hidden");
    }
  }

  // Activity card
  const total = currentTabState?.count ?? 0;
  byId("intercept-total").textContent = String(total);
  const listEl = byId("intercept-list");
  listEl.replaceChildren();
  if (!currentTabState || total === 0) {
    const empty = document.createElement("span");
    empty.className = "empty";
    empty.textContent = "No WebAuthn nag probes detected on this tab.";
    listEl.appendChild(empty);
  } else {
    for (const [api, count] of Object.entries(currentTabState.apis)) {
      const chip = document.createElement("span");
      chip.className = "api-chip";
      chip.textContent = `${api} ×${count}`;
      listEl.appendChild(chip);
    }
  }
}

async function saveAndReload(next: Settings, reload = true): Promise<void> {
  const res = await ext.runtime.sendMessage({ type: "SAVE_AND_SYNC", settings: next });
  currentSettings = res.settings;
  render();
  if (reload && currentTabId !== null && currentHost) {
    byId("reload-hint").classList.remove("hidden");
    await ext.tabs.reload(currentTabId).catch(() => {});
    setTimeout(() => byId("reload-hint").classList.add("hidden"), 900);
  }
}

async function init(): Promise<void> {
  const tabs = await ext.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs[0];
  currentTabId = typeof activeTab?.id === "number" ? activeTab.id : null;
  currentHost = extractHostnameFromUrl(activeTab?.url);
  currentBase = currentHost ? suggestBaseDomain(currentHost) : null;
  useBaseScope = Boolean(currentBase);

  // Also ensure dynamic script registrations are healthy (helpful after Safari relaunch)
  await ext.runtime.sendMessage({ type: "SYNC" }).catch(() => {});
  const res = await ext.runtime.sendMessage({ type: "GET_TAB_STATE", tabId: currentTabId });
  currentSettings = res.settings;
  currentTabState = res.tabState;
  render();

  byId<HTMLInputElement>("master-toggle").addEventListener("change", (e) => {
    if (!currentSettings) return;
    const enabled = (e.target as HTMLInputElement).checked;
    void saveAndReload({ ...currentSettings, enabled }, true);
  });

  byId("scope-exact").addEventListener("click", () => {
    useBaseScope = false;
    render();
  });

  byId("scope-base").addEventListener("click", () => {
    useBaseScope = true;
    render();
  });

  byId("primary-btn").addEventListener("click", () => {
    if (!currentSettings || !currentHost) return;
    const scope = activeScope()!;
    const s = currentSettings;

    if (s.mode === "whitelist") {
      const exists = s.whitelist.some((r) => ruleMatchesHost(r, currentHost!));
      const whitelist = exists
        ? s.whitelist.filter((r) => !ruleMatchesHost(r, currentHost!))
        : [...s.whitelist, { host: scope.host, includeSubdomains: scope.includeSubdomains }];
      void saveAndReload({ ...s, whitelist }, true);
    } else {
      const exists = s.blacklist.some((r) => ruleMatchesHost(r, currentHost!));
      const blacklist = exists
        ? s.blacklist.filter((r) => !ruleMatchesHost(r, currentHost!))
        : [
            ...s.blacklist,
            {
              host: scope.host,
              includeSubdomains: scope.includeSubdomains,
              level: s.defaultLevel,
            },
          ];
      void saveAndReload({ ...s, blacklist }, true);
    }
  });

  byId("temp-btn").addEventListener("click", async () => {
    if (!currentSettings || !currentHost) return;
    const decision = evaluateSiteDecision(currentSettings, currentHost);
    if (decision.action === "allow" && decision.reason === "temp-allow") {
      const tempAllows = currentSettings.tempAllows.filter(
        (t) => !ruleMatchesHost(t, currentHost!),
      );
      await saveAndReload({ ...currentSettings, tempAllows }, true);
      return;
    }
    const scope = activeScope()!;
    const res = await ext.runtime.sendMessage({
      type: "TEMP_ALLOW",
      host: scope.host,
      includeSubdomains: scope.includeSubdomains,
      minutes: 10,
    });
    currentSettings = res.settings;
    render();
    if (currentTabId !== null) {
      byId("reload-hint").classList.remove("hidden");
      await ext.tabs.reload(currentTabId).catch(() => {});
    }
  });

  const setLevel = async (level: ApiLevel) => {
    if (!currentHost) return;
    const scope = activeScope()!;
    const res = await ext.runtime.sendMessage({
      type: "SET_SITE_LEVEL",
      host: scope.host,
      includeSubdomains: scope.includeSubdomains,
      level,
    });
    currentSettings = res.settings;
    render();
    if (currentTabId !== null) {
      byId("reload-hint").classList.remove("hidden");
      await ext.tabs.reload(currentTabId).catch(() => {});
    }
  };

  byId("level-quiet").addEventListener("click", () => void setLevel("quiet"));
  byId("level-strict").addEventListener("click", () => void setLevel("strict"));

  byId("mode-whitelist").addEventListener("click", () => {
    if (!currentSettings || currentSettings.mode === "whitelist") return;
    void saveAndReload({ ...currentSettings, mode: "whitelist" }, true);
  });

  byId("mode-blacklist").addEventListener("click", () => {
    if (!currentSettings || currentSettings.mode === "blacklist") return;
    void saveAndReload({ ...currentSettings, mode: "blacklist" }, true);
  });

  byId("open-options").addEventListener("click", () => {
    void ext.runtime.openOptionsPage();
  });
}

void init();
