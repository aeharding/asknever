/**
 * Pure WebAuthn API disablement — zero DOM access, zero network calls, zero
 * extension-identifying strings, symbols, or events exposed to web pages.
 */

export interface GuardTargetGlobal {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  PublicKeyCredential?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  CredentialsContainer?: { prototype?: any };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  navigator?: { credentials?: any };
  DOMException?: typeof DOMException;
}

// Private module-scoped WeakSet: never adds any property or global Symbol to `window`.
const guardedGlobals = new WeakSet<object>();

function makeNotSupportedError(g: GuardTargetGlobal): Error {
  const Ctor = g.DOMException ?? globalThis.DOMException;
  if (typeof Ctor === "function") {
    return new Ctor("The operation is not supported.", "NotSupportedError");
  }
  const err = new Error("The operation is not supported.");
  err.name = "NotSupportedError";
  return err;
}

function isPublicKeyRequest(options: unknown): boolean {
  if (!options || typeof options !== "object") return false;
  const rec = options as Record<string, unknown>;
  return "publicKey" in rec && rec.publicKey != null;
}

function defineReadonlyMethod(obj: object, prop: string, fn: unknown): void {
  try {
    Object.defineProperty(obj, prop, {
      value: fn,
      writable: false,
      configurable: false,
      enumerable: true,
    });
  } catch {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (obj as any)[prop] = fn;
    } catch {
      // Ignore non-configurable host properties
    }
  }
}

/**
 * Disables WebAuthn on `g` (normally `window` in MAIN world) so the site observes
 * a browser without WebAuthn support, while preserving non-WebAuthn credential calls.
 */
export function disableWebAuthn(g: GuardTargetGlobal): boolean {
  if (guardedGlobals.has(g)) return false;
  guardedGlobals.add(g);

  // 1. Reject publicKey calls on CredentialsContainer.prototype.{create,get}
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
      defineReadonlyMethod(target, "create", function (this: unknown, options?: unknown): Promise<unknown> {
        if (isPublicKeyRequest(options)) {
          return Promise.reject(makeNotSupportedError(g));
        }
        return origCreate.apply(this, arguments);
      });
    }

    if (typeof t.get === "function") {
      const origGet = t.get;
      defineReadonlyMethod(target, "get", function (this: unknown, options?: unknown): Promise<unknown> {
        if (isPublicKeyRequest(options)) {
          return Promise.reject(makeNotSupportedError(g));
        }
        return origGet.apply(this, arguments);
      });
    }
  }

  // 2. Remove window.PublicKeyCredential completely (so `in window` and `typeof` both report absent)
  if ("PublicKeyCredential" in g) {
    let deleted = false;
    try {
      deleted = delete g.PublicKeyCredential;
    } catch {
      deleted = false;
    }
    if (!deleted || g.PublicKeyCredential !== undefined) {
      try {
        Object.defineProperty(g, "PublicKeyCredential", {
          value: undefined,
          writable: false,
          configurable: false,
          enumerable: false,
        });
      } catch {
        // Ignore if non-configurable
      }
    }
  }

  return true;
}
