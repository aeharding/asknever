# Security Model — AskNever

Because AskNever operates on login and authentication origins (`http://*/*`, `https://*/*`), it is intentionally designed to be minimal, unfingerprintable, and auditable in under a minute:

## Hard Security Invariants
1. **Zero network access:** Extension pages enforce `content_security_policy: "default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none';"`. AskNever makes zero network requests and sends zero telemetry.
2. **Zero DOM / credential / cookie reads:** The entire `MAIN`-world guard (`src/inject/guard-core.ts`, ~115 lines bundled) never reads `document`, form inputs, passwords, cookies, or `localStorage`. It only removes `window.PublicKeyCredential` / `Authenticator*Response` globals and rejects `publicKey` calls on `CredentialsContainer.prototype.{create,get}`.
3. **Zero extension fingerprinting / page-side leakage:**
   - Rejects `publicKey` calls with the spec-standard `DOMException("The operation is not supported.", "NotSupportedError")` with a stripped `stack` — zero extension names, URLs, or custom messages.
   - Uses a private module-scoped `WeakSet` (never writes properties or `Symbol.for` entries onto `window`).
   - Zero `CustomEvent`s and zero `ISOLATED`-world bridge scripts.
4. **Zero runtime dependencies & unminified builds:** `package.json` has zero production dependencies, and `dist/{chrome,firefox,safari}` ships unminified, human-readable JS.
5. **Zero injection where unneeded:**
   - In **Blacklist mode**, `scripting.registerContentScripts` registers *only* on explicitly listed origins (zero bytes injected anywhere else).
   - In **Whitelist mode**, allowed sites and active temporary bypasses are excluded via `excludeMatches` so the browser itself skips injection before page parse.
6. **Reproducible, attested supply chain:**
   - All GitHub Actions are pinned to full 40-character commit SHAs with `persist-credentials: false`, minimal `permissions`, and `npm ci --ignore-scripts`.
   - `scripts/package.mjs` generates deterministic ZIP/XPI archives (sorted POSIX paths, `SOURCE_DATE_EPOCH` timestamps, fixed `0644` mode, zero extra fields), verified by `npm run verify:repro` in CI.
   - Tagged releases attach SLSA Build Provenance attestations (`actions/attest-build-provenance`) for all 3 browser archives, `SHA256SUMS`, and per-file `CONTENT_SHA256SUMS` (for verifying Mozilla AMO / Chrome Web Store re-signed packages), anchored by GitHub Immutable Releases.
