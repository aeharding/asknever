export type ListMode = "whitelist" | "blacklist";
export type ApiLevel = "quiet" | "strict";

export interface DomainRule {
  /** Normalized lowercase hostname without leading wildcard (e.g. "google.com" or "id.home.arpa"). */
  host: string;
  /** If true, matches both host and *.host. */
  includeSubdomains: boolean;
  /** Only used for blacklist rules or per-site level overrides in whitelist mode. */
  level?: ApiLevel;
}

export interface TempAllow {
  host: string;
  includeSubdomains: boolean;
  /** Unix epoch milliseconds when this temporary allow expires. */
  expiresAt: number;
}

export interface Settings {
  /** Master kill switch. */
  enabled: boolean;
  /**
   * - "whitelist": Silence passkey nags everywhere by default EXCEPT sites in `whitelist`.
   * - "blacklist": Allow WebAuthn everywhere EXCEPT sites in `blacklist`.
   */
  mode: ListMode;
  /** Default WebAuthn API policy used when silencing a site ("quiet" keeps explicit sign-in working). */
  defaultLevel: ApiLevel;
  /** Sites allowed to use full WebAuthn in whitelist mode. */
  whitelist: DomainRule[];
  /** Sites silenced in blacklist mode (each may choose "quiet" or "strict"). */
  blacklist: DomainRule[];
  /**
   * Optional per-site API level overrides when in whitelist mode
   * (e.g., global is "quiet", but force "strict" on a stubborn site).
   */
  siteLevels: DomainRule[];
  /** Temporary "Allow for 10 min" bypasses (auto-cleaned via alarms). */
  tempAllows: TempAllow[];
}

export type InterceptApi =
  | "isUVPAA"
  | "isConditionalMediation"
  | "getClientCapabilities"
  | "credentials.create"
  | "credentials.get(conditional)"
  | "credentials.get(publicKey)"
  | "PublicKeyCredential";

export interface InterceptEventDetail {
  api: InterceptApi;
  level: ApiLevel;
  timestamp: number;
}

export interface TabInterceptState {
  count: number;
  apis: Record<string, number>;
  lastLevel: ApiLevel | null;
}

export type SiteDecision =
  | { action: "allow"; reason: "disabled" | "whitelist" | "not-blacklisted" | "temp-allow"; expiresAt?: number }
  | { action: "silence"; level: ApiLevel; reason: "default-quiet" | "site-override" | "blacklist" };
