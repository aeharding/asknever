export type ListMode = "whitelist" | "blacklist";

export interface DomainRule {
  /** Normalized lowercase hostname without leading wildcard (e.g. "google.com" or "id.home.arpa"). */
  host: string;
  /** If true, matches both host and *.host. */
  includeSubdomains: boolean;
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
   * - "whitelist": Disable WebAuthn everywhere EXCEPT sites in `whitelist`.
   * - "blacklist": Allow WebAuthn everywhere EXCEPT sites in `blacklist`.
   */
  mode: ListMode;
  /** Sites allowed to use WebAuthn in whitelist mode. */
  whitelist: DomainRule[];
  /** Sites where WebAuthn is disabled in blacklist mode. */
  blacklist: DomainRule[];
  /** Temporary "Allow 10m" bypasses (auto-cleaned via alarms). */
  tempAllows: TempAllow[];
}

export type SiteDecision =
  | { action: "allow"; reason: "disabled" | "whitelist" | "not-blacklisted" | "temp-allow"; expiresAt?: number }
  | { action: "block"; reason: "default-block" | "blacklist" };
