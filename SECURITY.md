# Security Model — AskNever

Because AskNever operates on login and authentication origins (`http://*/*`, `https://*/*`), it is intentionally designed to be minimal, verifiable, and zero-trust:

## Hard Security Invariants
1. **Zero network access:** Extension pages enforce `content_security_policy: "default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none';"`. AskNever makes zero network requests and sends zero telemetry.
2. **Zero DOM / credential / cookie reads:** The `MAIN`-world guard (`src/inject/guard-core.ts`) never reads `document`, form inputs, passwords, cookies, or `localStorage`. It only wraps `PublicKeyCredential` static capability methods and `CredentialsContainer.prototype.{create,get}`.
3. **Zero runtime dependencies:** `package.json` contains zero production dependencies (`esbuild` and `typescript` are dev/build-time only).
4. **Readable unminified output:** `npm run build` outputs unminified, human-readable JS in `dist/{chrome,firefox,safari}` so reviewers and store auditors can inspect every shipped line directly.
5. **Zero injection where unneeded:**
   - In **Blacklist mode**, `scripting.registerContentScripts` registers *only* on explicitly listed origins (zero bytes injected anywhere else).
   - In **Whitelist mode**, allowed sites and active temporary bypasses are excluded via `excludeMatches` so the browser itself skips injection before page parse.
6. **Reproducible, attested supply chain:**
   - All GitHub Actions are pinned to full 40-character commit SHAs with `persist-credentials: false`, minimal `permissions`, and `npm ci --ignore-scripts`.
   - `scripts/package.mjs` generates deterministic ZIP/XPI archives (sorted POSIX paths, `SOURCE_DATE_EPOCH` timestamps, fixed `0644` mode, zero extra fields), verified by `npm run verify:repro` in CI.
   - Tagged releases attach SLSA Build Provenance attestations (`actions/attest-build-provenance`) for all 3 browser archives and `SHA256SUMS`.

## Threat Model Notes
- **Page-side `CustomEvent` spoofing:** The `MAIN`-world guard dispatches a `CustomEvent("asknever:intercept")` to the `ISOLATED`-world bridge solely to increment the cosmetic per-tab badge counter (capped at `999`). A malicious page dispatching synthetic events cannot modify settings, bypass policy, or access extension storage/APIs.
- **No password-manager interference:** Non-WebAuthn `navigator.credentials.get()` / `create()` calls (e.g., `password` or `federated` credentials) pass through untouched. In default **Quiet** mode, explicit user-initiated `navigator.credentials.get({ publicKey })` also passes through untouched so existing passkeys continue to sign in cleanly.
