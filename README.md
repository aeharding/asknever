# AskNever

> **I decide when and where to use passkeys. Not you.**

Passkeys are great. What's exhausting is every website on Earth ambushing you with **"Simplify your sign-in — Create a passkey!"** modals where the only escape hatch is **"Ask me later."**

*Later* means tomorrow. And next Tuesday. And every single login until you misclick.

**AskNever** is a tiny, zero-telemetry WebExtension for **Chrome, Firefox, and Safari (macOS + iOS)** that silences passkey enrollment nags cleanly at the **WebAuthn API layer** — with **zero DOM/CSS content blocking**, zero brittle selector lists, and full user control via **Whitelist** or **Blacklist** mode.

---

## Philosophy

- **Pro-passkey, anti-nag.** Use passkeys on the accounts you trust, with the password manager or hardware key *you* choose, on *your* schedule.
- **Zero DOM or CSS blocking.** AskNever never reads a page's HTML, hides elements, or clicks buttons. It simply tells websites the truth you want them to hear at the WebAuthn API boundary.
- **No "Ask later" — just silence.** When you actually want to enroll a passkey in Account Settings, click **Allow 10m** in the toolbar (or whitelist the site). When the timer expires, AskNever quietly locks the door behind you.
- **Auditable in 60 seconds.** Zero runtime dependencies, zero network requests (`connect-src 'none'`), unminified readable build output.

---

## How It Works (WebAuthn API Layer)

AskNever uses Manifest V3's `scripting.registerContentScripts({ world: "MAIN", runAt: "document_start" })` (supported natively in **Chrome 102+**, **Firefox 128+**, and **Safari 18+**) to apply your policy *before* a site's first line of JavaScript runs.

| WebAuthn API | **Quiet** *(Default)* | **Strict** |
| :--- | :--- | :--- |
| `PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()` | Returns `false` | `PublicKeyCredential` hidden (`undefined`) |
| `PublicKeyCredential.isConditionalMediationAvailable()` | Returns `false` | `PublicKeyCredential` hidden (`undefined`) |
| `PublicKeyCredential.getClientCapabilities()` *(WebAuthn L3)* | Forces `userVerifyingPlatformAuthenticator`, `passkeyPlatformAuthenticator`, `conditionalGet`, `conditionalCreate` *(silent auto-enroll!)*, and `hybridTransport` to `false` | `PublicKeyCredential` hidden (`undefined`) |
| `navigator.credentials.create({ publicKey })` | Blocked (`NotAllowedError`) | Blocked (`NotAllowedError`) |
| `navigator.credentials.get({ publicKey, mediation: "conditional" })` | Blocked (`NotAllowedError`) — stops autofill nags | Blocked (`NotAllowedError`) |
| `navigator.credentials.get({ publicKey })` *(explicit sign-in)* | **Allowed** — existing passkeys keep signing you in! | Blocked (`NotAllowedError`) |
| Non-WebAuthn `navigator.credentials` (`password`, `federated`, `otp`) | **Untouched** | **Untouched** |

### Whitelist vs. Blacklist Mode
- **Whitelist Mode (Default — "Default Quiet"):** Passkey nags are silenced everywhere by default. Add sites you actually use passkeys on (e.g., `github.com`, `id.home.arpa`, `*.google.com`) and AskNever skips injecting into them entirely via `excludeMatches`.
- **Blacklist Mode ("Opt-In Silence"):** WebAuthn runs normally everywhere *except* sites you add to your blocklist. AskNever injects **zero bytes of JavaScript** into any site not on your list.
- **Per-site `Quiet` vs. `Strict`:** Stubborn site still nagging even when capability probes return `false`? Flip just that site to **Strict** in one click.
- **Allow 10m:** Temporarily unlocks WebAuthn on the current site for 10 minutes (`alarms`-backed) so you can intentionally enroll a passkey without remembering to re-enable protection.

> **Honest caveat:** Because AskNever intentionally does **zero DOM/content blocking**, a site that renders a static server-side "Try passkeys!" banner *without* probing browser WebAuthn APIs will still show that banner — though clicking it can't hijack your authenticator. Most major sites check `isUserVerifyingPlatformAuthenticatorAvailable()` or `getClientCapabilities()` before nagging.

---

## Permissions & Privacy

Passkey nags live on login pages, so you *should* be skeptical of any extension that runs there. Here is every permission AskNever requests and why:

| Permission | Why it's needed | What AskNever NEVER does |
| :--- | :--- | :--- |
| `scripting` | Dynamically register/unregister the tiny `MAIN`-world API guard via `registerContentScripts` | Never injects on allowed sites (`excludeMatches`) or unlisted sites in Blacklist mode |
| `storage` | Store your whitelist/blacklist & preferences locally in `storage.local` | Zero cloud sync, zero analytics, zero telemetry |
| `alarms` | Auto-expire **Allow 10m** temporary bypasses cleanly | — |
| `activeTab` | Show the current tab's hostname in the toolbar popup | Never tracks browsing history |
| `http://*/*`, `https://*/*` | Required by MV3 for `document_start` injection in Whitelist mode | Extension CSP enforces `connect-src 'none'` — **zero network access** |

See [SECURITY.md](./SECURITY.md) for the full threat model and audit guide.

---

## Build & Install (Chrome, Firefox, Safari)

Requires Node.js `>= 22` (tested on Node `24`).

```bash
npm install
npm run typecheck
npm test
npm run build
```

This builds three ready-to-load browser bundles:

- **Chrome / Brave / Edge (`dist/chrome`):** Open `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `dist/chrome`.
- **Firefox (`dist/firefox`):** Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `dist/firefox/manifest.json` *(or run `npm run package` for `release/asknever-*-firefox.xpi`)*.
- **Safari — macOS & iOS (`dist/safari`):** On macOS with Xcode installed, run:
  ```bash
  ./scripts/build-safari.sh
  ```
  Then open `safari-xcode/AskNever/AskNever.xcodeproj` in Xcode to build and enable for macOS Safari and iOS/iPadOS Safari.

---

## Verifying Attestations & Reproducing Builds

Every tagged release is designed for **GitHub Immutable Releases** with **SLSA Build Provenance attestations** (`actions/attest-build-provenance`), SHA-pinned CI workflows, and **bit-for-bit deterministic** `.zip`/`.xpi` archives (zero timestamps, zero UID/GID metadata, sorted POSIX entries, unminified readable JS).

```bash
# 1. Verify the immutable release & SLSA provenance (example for v0.1.0)
gh release verify v0.1.0 -R aeharding/asknever
gh attestation verify asknever-0.1.0-firefox.xpi --repo aeharding/asknever --signer-workflow aeharding/asknever/.github/workflows/release.yml --source-ref refs/tags/v0.1.0 --deny-self-hosted-runners

# 2. Reproduce bit-for-bit locally and compare SHA-256
npm ci --ignore-scripts && SOURCE_DATE_EPOCH=$(git log -1 --pretty=%ct) npm run package && (cd release && sha256sum -c SHA256SUMS)
```

---

## Try It Live (Local WebAuthn Probe Bench)

Serve the included probe page locally and test **Quiet**, **Strict**, and **Whitelisted** modes in real time:

```bash
python3 -m http.server 8080 -d test-page
```

Open `http://localhost:8080`, click **Run All Capability Probes**, and watch the AskNever toolbar badge count every silenced probe.

---

## License

MIT — see [LICENSE](./LICENSE).
