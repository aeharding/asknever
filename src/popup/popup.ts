import { ext } from "../shared/browser.ts";
import {
  evaluateSiteDecision,
  extractHostnameFromUrl,
  formatRuleLabel,
  isLocalOnlyHost,
  ruleMatchesHost,
  suggestBaseDomain,
} from "../shared/domains.ts";
import type { Settings } from "../shared/types.ts";

let currentSettings: Settings | null = null;
let currentTabId: number | null = null;
let currentHost: string | null = null;
let currentOrigin: string | null = null;
let currentBase: string | null = null;
let hasOriginPermission = true;
let useBaseScope = true;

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

function flashReloadHint(): void {
  const el = byId("reload-hint");
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 900);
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
    return;
  }

  siteCard.classList.remove("hidden");
  nonHttpCard.classList.add("hidden");

  const decision = evaluateSiteDecision(s, currentHost);
  byId("site-host").textContent = currentHost;

  const badge = byId("site-badge");
  const detail = byId("site-detail");
  badge.className = "pill";

  if (!s.enabled) {
    badge.textContent = "Paused";
    badge.classList.add("paused");
    detail.textContent = "AskNever is paused globally. WebAuthn is active on all sites.";
  } else if (decision.action === "block" && !hasOriginPermission) {
    badge.textContent = "Needs Access";
    badge.classList.add("paused");
    detail.textContent =
      "Grant AskNever website access in browser extension settings so it can disable WebAuthn here.";
  } else if (decision.action === "allow") {
    badge.classList.add("allowed");
    if (decision.reason === "temp-allow" && decision.expiresAt) {
      badge.textContent = `Allowed · ${formatRemaining(decision.expiresAt)}`;
      detail.textContent = "WebAuthn is temporarily unlocked for passkey login or enrollment.";
    } else if (decision.reason === "whitelist") {
      badge.textContent = "Whitelisted";
      detail.textContent = "Zero code injected. Native WebAuthn passkeys are active on this site.";
    } else {
      badge.textContent = "Allowed";
      detail.textContent = "Zero code injected (not on your blacklist).";
    }
  } else {
    badge.classList.add("quiet");
    badge.textContent = "WebAuthn Off";
    detail.textContent = "WebAuthn appears unsupported on this site. Non-passkey logins stay untouched.";
  }

  const activeList = s.mode === "whitelist" ? s.whitelist : s.blacklist;
  const matchedRules = activeList.filter((r) => ruleMatchesHost(r, currentHost!));
  const isListed = matchedRules.length > 0;

  // Show scope toggle only when adding a new rule on a subdomain; when already listed,
  // show the exact matching rule so removal never surprises the user.
  const scopeRow = byId("scope-row");
  if (!isListed && currentBase) {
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
  const newLabel = scope.includeSubdomains ? `*.${scope.host}` : scope.host;
  const matchedLabel =
    matchedRules.length === 1
      ? formatRuleLabel(matchedRules[0]!)
      : `${matchedRules.length} matching rules`;

  const primaryBtn = byId("primary-btn");
  const tempBtn = byId("temp-btn");

  if (s.mode === "whitelist") {
    primaryBtn.textContent = isListed ? `Remove ${matchedLabel}` : `Allow ${newLabel}`;
  } else {
    primaryBtn.textContent = isListed ? `Unblock ${matchedLabel}` : `Disable on ${newLabel}`;
  }

  if (decision.action === "allow" && decision.reason === "temp-allow") {
    tempBtn.textContent = "End 10m";
    tempBtn.classList.remove("hidden");
  } else if (decision.action === "block") {
    tempBtn.textContent = "Allow 10m";
    tempBtn.classList.remove("hidden");
  } else {
    tempBtn.classList.add("hidden");
  }
}

async function saveAndReload(next: Settings, reload = true): Promise<void> {
  const res = await ext.runtime.sendMessage({ type: "SAVE_AND_SYNC", settings: next });
  if (!res?.ok) {
    byId("site-detail").textContent = "Failed to apply rule — check domain format in Settings.";
    return;
  }
  currentSettings = res.settings;
  render();
  if (reload && currentTabId !== null && currentHost) {
    flashReloadHint();
    await ext.tabs.reload(currentTabId).catch(() => {});
  }
}

async function init(): Promise<void> {
  const tabs = await ext.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs[0];
  currentTabId = typeof activeTab?.id === "number" ? activeTab.id : null;
  currentHost = extractHostnameFromUrl(activeTab?.url);
  if (activeTab?.url) {
    try {
      const u = new URL(activeTab.url);
      if (u.protocol === "http:" || u.protocol === "https:") {
        // WebExtension match patterns forbid port numbers; use hostname without port.
        currentOrigin = `${u.protocol}//${u.hostname}/*`;
      }
    } catch {
      currentOrigin = null;
    }
  }
  currentBase = currentHost ? suggestBaseDomain(currentHost) : null;
  useBaseScope = Boolean(currentBase);

  if (currentOrigin && ext.permissions?.contains) {
    try {
      hasOriginPermission = await ext.permissions
        .contains({ origins: [currentOrigin] })
        .catch(() => true);
    } catch {
      hasOriginPermission = true;
    }
  }

  const res = await ext.runtime.sendMessage({ type: "GET_SETTINGS" });
  currentSettings = res.settings;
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
        : [...s.blacklist, { host: scope.host, includeSubdomains: scope.includeSubdomains }];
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
    if (res?.ok) {
      currentSettings = res.settings;
      render();
      if (currentTabId !== null) {
        flashReloadHint();
        await ext.tabs.reload(currentTabId).catch(() => {});
      }
    }
  });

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
