/**
 * Pure WebAuthn API disablement — zero DOM access, zero network calls, zero
 * extension-identifying strings, symbols, stack frames, or events exposed to pages.
 */

export interface GuardTargetGlobal {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  PublicKeyCredential?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  AuthenticatorResponse?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  AuthenticatorAttestationResponse?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  AuthenticatorAssertionResponse?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  CredentialsContainer?: { prototype?: any };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  navigator?: { credentials?: any };
  DOMException?: typeof DOMException;
}

const WEBAUTHN_GLOBALS = [
  "PublicKeyCredential",
  "AuthenticatorResponse",
  "AuthenticatorAttestationResponse",
  "AuthenticatorAssertionResponse",
] as const;

// Private module-scoped WeakSet: never adds any property or global Symbol to `window`.
const guardedGlobals = new WeakSet<object>();

function hasGetterFor(obj: object, prop: string): boolean {
  let cur: object | null = obj;
  while (cur) {
    const desc = Object.getOwnPropertyDescriptor(cur, prop);
    if (desc) return typeof desc.get === "function";
    cur = Object.getPrototypeOf(cur);
  }
  return false;
}

function hideGlobalProperty(g: Record<string, unknown>, key: string): void {
  if (!(key in g)) return;
  let deleted = false;
  try {
    deleted = delete g[key];
  } catch {
    deleted = false;
  }
  if (!deleted || g[key] !== undefined) {
    try {
      Object.defineProperty(g, key, {
        value: undefined,
        writable: false,
        configurable: false,
        enumerable: false,
      });
    } catch {
      // Non-configurable in specialized runtime
    }
  }
}

/**
 * Disables WebAuthn on `g` (normally `window` in MAIN world) so sites observe
 * a browser where WebAuthn is unsupported, while preserving non-WebAuthn calls.
 */
export function disableWebAuthn(g: GuardTargetGlobal): boolean {
  if (guardedGlobals.has(g)) return false;
  guardedGlobals.add(g);

  // Capture intrinsics at document_start so page scripts cannot tamper with them later
  const DOMExceptionCtor = g.DOMException ?? globalThis.DOMException;
  const rejectPromise = Promise.reject.bind(Promise);
  const reflectApply = Reflect.apply;
  const defineProp = Object.defineProperty;

  function rejectUnsupported(): Promise<never> {
    const err =
      typeof DOMExceptionCtor === "function"
        ? new DOMExceptionCtor("The operation is not supported.", "NotSupportedError")
        : Object.assign(new Error("The operation is not supported."), { name: "NotSupportedError" });
    // Strip stack trace so extension URLs / internal function names are never exposed
    try {
      defineProp(err, "stack", { value: "", writable: true, configurable: true, enumerable: false });
    } catch {
      // Ignore if host froze stack
    }
    return rejectPromise(err);
  }

  // Single-read check that also closes getter TOCTOU ({ get publicKey() { ... } })
  function shouldBlockOptions(options: unknown): boolean {
    if (!options || typeof options !== "object") return false;
    if (!("publicKey" in options)) return false;
    if (hasGetterFor(options, "publicKey")) return true;
    return (options as Record<string, unknown>).publicKey != null;
  }

  const credTargets: object[] = [];
  if (g.CredentialsContainer?.prototype) {
    credTargets.push(g.CredentialsContainer.prototype);
  }
  if (
    g.navigator?.credentials &&
    (!g.CredentialsContainer?.prototype ||
      Object.prototype.hasOwnProperty.call(g.navigator.credentials, "create") ||
      Object.prototype.hasOwnProperty.call(g.navigator.credentials, "get"))
  ) {
    credTargets.push(g.navigator.credentials);
  }

  for (const target of credTargets) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const t = target as any;

    if (typeof t.create === "function") {
      const origCreate = t.create;
      // Method shorthand: non-constructible, .name === "create", .length === 0 (matches native WebIDL)
      const wrappedCreate = {
        create(...args: unknown[]): Promise<unknown> {
          if (shouldBlockOptions(args[0])) return rejectUnsupported();
          return reflectApply(origCreate, this, args);
        },
      }.create;
      try {
        defineProp(target, "create", {
          value: wrappedCreate,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      } catch {
        // Ignore non-configurable
      }
    }

    if (typeof t.get === "function") {
      const origGet = t.get;
      const wrappedGet = {
        get(...args: unknown[]): Promise<unknown> {
          if (shouldBlockOptions(args[0])) return rejectUnsupported();
          return reflectApply(origGet, this, args);
        },
      }.get;
      try {
        defineProp(target, "get", {
          value: wrappedGet,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      } catch {
        // Ignore non-configurable
      }
    }
  }

  for (const key of WEBAUTHN_GLOBALS) {
    hideGlobalProperty(g as Record<string, unknown>, key);
  }

  return true;
}
