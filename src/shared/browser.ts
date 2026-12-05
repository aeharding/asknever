/**
 * Minimal promise-safe WebExtension API shim across Chrome, Firefox, and Safari MV3.
 * Avoids third-party polyfill dependencies while handling both `browser.*` and `chrome.*`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
const root: any = (globalThis as any).browser ?? (globalThis as any).chrome;

export interface WebExtApi {
  storage: {
    local: {
      get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, any>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    onChanged: {
      addListener(cb: (changes: Record<string, any>, area: string) => void): void;
    };
  };
  scripting: {
    registerContentScripts(scripts: any[]): Promise<void>;
    unregisterContentScripts(filter?: { ids?: string[] }): Promise<void>;
    getRegisteredContentScripts(filter?: { ids?: string[] }): Promise<any[]>;
  };
  alarms: {
    create(name: string, alarmInfo: { when?: number; delayInMinutes?: number }): void | Promise<void>;
    clear(name: string): Promise<boolean>;
    onAlarm: {
      addListener(cb: (alarm: { name: string }) => void): void;
    };
  };
  tabs: {
    query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<any[]>;
    reload(tabId: number): Promise<void>;
    onUpdated: {
      addListener(cb: (tabId: number, changeInfo: any, tab: any) => void): void;
    };
    onRemoved: {
      addListener(cb: (tabId: number) => void): void;
    };
  };
  action: {
    setBadgeText(details: { text: string; tabId?: number }): Promise<void>;
    setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<void>;
    setBadgeTextColor?(details: { color: string; tabId?: number }): Promise<void>;
  };
  runtime: {
    sendMessage(message: any): Promise<any>;
    openOptionsPage(): Promise<void>;
    onInstalled: { addListener(cb: (details: any) => void): void };
    onStartup: { addListener(cb: () => void): void };
    onMessage: { addListener(cb: (msg: any, sender: any, sendResponse: (res?: any) => void) => boolean | void): void };
  };
}

export const ext: WebExtApi = root;
