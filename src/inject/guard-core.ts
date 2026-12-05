import type { ApiLevel, InterceptApi } from "../shared/types.ts";

const INSTALLED_SYMBOL = Symbol.for("asknever.webauthn.installed");

export type InterceptCallback = (api: InterceptApi, level: ApiLevel) => void;

export interface GuardTargetGlobal {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  PublicKeyCredential?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  CredentialsContainer?: { prototype?: any };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  navigator?: { credentials?: any };
  DOMException?: typeof DOMException;
  [INSTALLED_SYMBOL]?: ApiLevel;
}

const QUIET_CAPABILITY_OVERRIDES: Record<string, boolean> = {
  userVerifyingPlatformAuthenticator: false,
  passkeyPlatformAuthenticator: false,
  conditionalGet: false,
  conditionalCreate: false,
  hybridTransport: false,
};

function makeNotAllowedError(g: GuardTargetGlobal, message: string): Error {
  const Ctor = g.DOMException ?? globalThis.DOMException;
  if (typeof Ctor === "function") {
    return new Ctor(message, "NotAllowedError");
  }
  const err = new Error(message);
  err.name = "NotAllowedError";
  return err;
}

function isPublicKeyRequest(options: unknown): boolean {
  if (!options || typeof options !== "object") return false;
  const rec = options as Record<string, unknown>;
  return "publicKey" in rec && rec.publicKey != null;
}

function isConditionalMediation(options: unknown): boolean {
  if (!options || typeof options !== "object") return false;
  return (options as Record<string, unknown>).mediation === "conditional";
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
      // Non-configurable host property; ignore cleanly.
    }
  }
}

/**
 * Installs AskNever's WebAuthn API guard onto `g` (normally `window` in MAIN world).
 * Zero DOM access, zero network calls, zero content blocking.
 */
export function installWebAuthnGuard(
  g: GuardTargetGlobal,
  level: ApiLevel,
  onIntercept: InterceptCallback = () => {},
): boolean {
  if (g[INSTALLED_SYMBOL]) return false;
  try {
    Object.defineProperty(g, INSTALLED_SYMBOL, {
      value: level,
      enumerable: false,
      configurable: false,
      writable: false,
    });
  } catch {
    g[INSTALLED_SYMBOL] = level;
  }

  // 1. Guard CredentialsContainer.prototype.{create,get} (and navigator.credentials if needed)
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
      const wrappedCreate = function (this: unknown, options?: unknown): Promise<unknown> {
        if (isPublicKeyRequest(options)) {
          onIntercept("credentials.create", level);
          return Promise.reject(
            makeNotAllowedError(
              g,
              "AskNever: passkey creation is disabled on this site. Allow this site in AskNever to enroll a passkey.",
            ),
          );
        }
        return origCreate.apply(this, arguments);
      };
      defineReadonlyMethod(target, "create", wrappedCreate);
    }

    if (typeof t.get === "function") {
      const origGet = t.get;
      const wrappedGet = function (this: unknown, options?: unknown): Promise<unknown> {
        if (isPublicKeyRequest(options)) {
          if (level === "strict") {
            onIntercept("credentials.get(publicKey)", level);
            return Promise.reject(
              makeNotAllowedError(
                g,
                "AskNever (Strict): WebAuthn is disabled on this site.",
              ),
            );
          }
          if (isConditionalMediation(options)) {
            onIntercept("credentials.get(conditional)", level);
            return Promise.reject(
              makeNotAllowedError(
                g,
                "AskNever: conditional passkey prompts are disabled on this site.",
              ),
            );
          }
        }
        // Explicit user-initiated passkey sign-in in Quiet mode & non-WebAuthn calls pass straight through
        return origGet.apply(this, arguments);
      };
      defineReadonlyMethod(target, "get", wrappedGet);
    }
  }

  // 2. Guard PublicKeyCredential static capability probes (or hide it completely in Strict mode)
  if (level === "strict") {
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
          // Ignore if non-configurable in a specialized runtime
        }
      }
    }
    return true;
  }

  // Quiet mode: keep PublicKeyCredential defined (so explicit passkey login works),
  // but return false for enrollment / platform / autofill nag probes.
  const pkc = g.PublicKeyCredential;
  if (pkc && (typeof pkc === "function" || typeof pkc === "object")) {
    defineReadonlyMethod(pkc, "isUserVerifyingPlatformAuthenticatorAvailable", () => {
      onIntercept("isUVPAA", level);
      return Promise.resolve(false);
    });

    defineReadonlyMethod(pkc, "isConditionalMediationAvailable", () => {
      onIntercept("isConditionalMediation", level);
      return Promise.resolve(false);
    });

    if (typeof pkc.getClientCapabilities === "function") {
      const origCaps = pkc.getClientCapabilities.bind(pkc);
      defineReadonlyMethod(pkc, "getClientCapabilities", async () => {
        onIntercept("getClientCapabilities", level);
        let base: Record<string, boolean> = {};
        try {
          const resolved = await origCaps();
          if (resolved && typeof resolved === "object") {
            base = { ...resolved };
          }
        } catch {
          base = {};
        }
        return { ...base, ...QUIET_CAPABILITY_OVERRIDES };
      });
    }
  }

  return true;
}
