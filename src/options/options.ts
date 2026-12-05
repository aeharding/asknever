import { ext } from "../shared/browser.ts";
import { formatRuleLabel, parseDomainInput } from "../shared/domains.ts";
import { loadSettings, sanitizeSettings } from "../shared/storage.ts";
import type { ApiLevel, DomainRule, Settings } from "../shared/types.ts";

let settings: Settings;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

function flashStatus(text: string): void {
  const el = byId("save-status");
  el.textContent = text;
  setTimeout(() => {
    if (el.textContent === text) el.textContent = "";
  }, 1800);
}

async function persist(next: Settings, message = "Saved"): Promise<void> {
  const res = await ext.runtime.sendMessage({ type: "SAVE_AND_SYNC", settings: next });
  settings = res.settings;
  render();
  flashStatus(message);
}

function renderRulesList(
  container: HTMLElement,
  rules: DomainRule[],
  showLevel: boolean,
  onRemove: (idx: number) => void,
  onLevelChange?: (idx: number, level: ApiLevel) => void,
): void {
  container.replaceChildren();
  if (rules.length === 0) {
    const li = document.createElement("li");
    li.className = "empty-row";
    li.textContent = "No sites added yet.";
    container.appendChild(li);
    return;
  }

  rules.forEach((rule, idx) => {
    const li = document.createElement("li");
    li.className = "rule-item";

    const host = document.createElement("span");
    host.className = "rule-host";
    host.textContent = formatRuleLabel(rule);

    const right = document.createElement("div");
    right.className = "rule-right";

    if (showLevel && onLevelChange) {
      const sel = document.createElement("select");
      for (const lv of ["quiet", "strict"] as const) {
        const opt = document.createElement("option");
        opt.value = lv;
        opt.textContent = lv === "quiet" ? "Quiet" : "Strict";
        opt.selected = (rule.level ?? settings.defaultLevel) === lv;
        sel.appendChild(opt);
      }
      sel.addEventListener("change", () => onLevelChange(idx, sel.value as ApiLevel));
      right.appendChild(sel);
    }

    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn danger";
    del.textContent = "Remove";
    del.addEventListener("click", () => onRemove(idx));
    right.appendChild(del);

    li.append(host, right);
    container.appendChild(li);
  });
}

function render(): void {
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
    input.checked = input.value === settings.mode;
  }
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="defaultLevel"]')) {
    input.checked = input.value === settings.defaultLevel;
  }

  const isWhitelist = settings.mode === "whitelist";
  byId("list-heading").textContent = isWhitelist ? "Whitelisted Sites (Passkeys Allowed)" : "Blacklisted Sites (Passkey Nags Silenced)";
  byId("list-desc").textContent = isWhitelist
    ? "WebAuthn is completely untouched on these sites. All other sites are silenced."
    : "AskNever injects ONLY into these sites. Every other site receives zero code.";
  byId("level-select").classList.toggle("hidden", isWhitelist);
  byId("overrides-card").classList.toggle("hidden", !isWhitelist);

  if (isWhitelist) {
    renderRulesList(
      byId("rules-list"),
      settings.whitelist,
      false,
      (idx) => void persist({ ...settings, whitelist: settings.whitelist.filter((_, i) => i !== idx) }),
    );
    renderRulesList(
      byId("overrides-list"),
      settings.siteLevels,
      true,
      (idx) => void persist({ ...settings, siteLevels: settings.siteLevels.filter((_, i) => i !== idx) }),
      (idx, level) => {
        const next = settings.siteLevels.map((r, i) => (i === idx ? { ...r, level } : r));
        void persist({ ...settings, siteLevels: next });
      },
    );
  } else {
    renderRulesList(
      byId("rules-list"),
      settings.blacklist,
      true,
      (idx) => void persist({ ...settings, blacklist: settings.blacklist.filter((_, i) => i !== idx) }),
      (idx, level) => {
        const next = settings.blacklist.map((r, i) => (i === idx ? { ...r, level } : r));
        void persist({ ...settings, blacklist: next });
      },
    );
  }

  // Active temporary allows
  const now = Date.now();
  const activeTemps = settings.tempAllows.filter((t) => t.expiresAt > now);
  const tempCard = byId("temp-card");
  tempCard.classList.toggle("hidden", activeTemps.length === 0);
  const tempList = byId("temp-list");
  tempList.replaceChildren();
  activeTemps.forEach((t, idx) => {
    const li = document.createElement("li");
    li.className = "rule-item";
    const host = document.createElement("span");
    host.className = "rule-host";
    host.textContent = formatRuleLabel(t);

    const right = document.createElement("div");
    right.className = "rule-right";
    const mins = Math.max(1, Math.ceil((t.expiresAt - now) / 60_000));
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = `${mins}m remaining`;

    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn danger";
    del.textContent = "Revoke";
    del.addEventListener("click", () => {
      void persist({ ...settings, tempAllows: activeTemps.filter((_, i) => i !== idx) });
    });

    right.append(tag, del);
    li.append(host, right);
    tempList.appendChild(li);
  });
}

async function init(): Promise<void> {
  settings = await loadSettings();
  render();

  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
    input.addEventListener("change", () => {
      void persist({ ...settings, mode: input.value as Settings["mode"] });
    });
  }
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="defaultLevel"]')) {
    input.addEventListener("change", () => {
      void persist({ ...settings, defaultLevel: input.value as ApiLevel });
    });
  }

  byId<HTMLFormElement>("add-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = byId<HTMLInputElement>("domain-input");
    const sub = byId<HTMLInputElement>("subdomains-check").checked;
    const errEl = byId("input-error");
    const parsed = parseDomainInput(input.value, sub);
    if (!parsed) {
      errEl.textContent = "Enter a valid hostname, wildcard (*.example.com), or URL.";
      errEl.classList.remove("hidden");
      return;
    }
    errEl.classList.add("hidden");
    input.value = "";

    if (settings.mode === "whitelist") {
      void persist({ ...settings, whitelist: [...settings.whitelist, parsed] });
    } else {
      const level = byId<HTMLSelectElement>("level-select").value as ApiLevel;
      void persist({ ...settings, blacklist: [...settings.blacklist, { ...parsed, level }] });
    }
  });

  byId<HTMLFormElement>("override-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = byId<HTMLInputElement>("override-input");
    const sub = byId<HTMLInputElement>("override-subdomains").checked;
    const level = byId<HTMLSelectElement>("override-level").value as ApiLevel;
    const parsed = parseDomainInput(input.value, sub);
    if (!parsed) return;
    input.value = "";
    void persist({ ...settings, siteLevels: [...settings.siteLevels, { ...parsed, level }] });
  });

  byId("export-btn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(settings, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "asknever-settings.json";
    a.click();
    URL.revokeObjectURL(url);
  });

  const importFile = byId<HTMLInputElement>("import-file");
  byId("import-btn").addEventListener("click", () => importFile.click());
  importFile.addEventListener("change", async () => {
    const file = importFile.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      await persist(sanitizeSettings(parsed), "Imported settings!");
    } catch {
      flashStatus("Invalid JSON file");
    }
    importFile.value = "";
  });
}

void init();
