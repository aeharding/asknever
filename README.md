# AskNever

> **I decide when and where to use passkeys. Not you.**

Passkeys are great. What's exhausting is every website on Earth ambushing you with **"Simplify your sign-in — Create a passkey!"** modals where the only escape hatch is **"Ask me later."**

*Later* means tomorrow. And next Tuesday. And every single login until you misclick.

**AskNever** is a tiny, zero-telemetry WebExtension for **Chrome, Firefox, and Safari (macOS + iOS)** that disables the **WebAuthn API** on sites you haven't opted into — with **zero DOM/CSS content blocking**, zero brittle selector lists, zero extension fingerprinting, and customizable **Whitelist** or **Blacklist** mode.

---

## Philosophy

- **Pro-passkey, anti-nag.** Use passkeys on the accounts you trust, with the password manager or hardware key *you* choose, on *your* schedule.
- **Zero DOM or CSS blocking.** AskNever never reads a page's HTML, hides elements, or clicks buttons. It simply disables `PublicKeyCredential` and WebAuthn `navigator.credentials` calls so sites see a browser with WebAuthn turned off.
- **Indistinguishable from native.** Zero `"AskNever"` strings in error messages, zero global symbols on `window`, zero custom DOM events, zero `ISOLATED`-world bridge scripts.
- **Less code = more auditable.** One ~50-line `MAIN`-world guard, zero runtime dependencies, zero network access (`connect-src 'none'`), unminified readable build output.

---

## How It Works

AskNever uses Manifest V3's `scripting.registerContentScripts({ world: "MAIN", runAt: "document_start" })` (supported natively in **Chrome 102+**, **Firefox 128+**, and **Safari 18+**) to disable WebAuthn *before* a site's first line of JavaScript runs:

| Surface | When Active | When Whitelisted / Allowed |
| :--- | :--- | :--- |
| `window.PublicKeyCredential` | Removed (`undefined`, not `in window`) | **Zero code injected** — native WebAuthn |
| `navigator.credentials.create({ publicKey })` | Rejects with standard `DOMException("The operation is not supported.", "NotSupportedError")` | Native WebAuthn |
| `navigator.credentials.get({ publicKey })` | Rejects with standard `NotSupportedError` | Native WebAuthn |
| Non-WebAuthn `navigator.credentials` (`password`, `federated`, `otp`) | **Untouched** | **Untouched** |

### Whitelist vs. Blacklist Mode
- **Whitelist Mode (Default — "Default Off"):** WebAuthn is disabled everywhere by default. Add the sites you actually use passkeys on (e.g., `github.com`, `id.home.arpa`, `*.google.com`) and AskNever skips injecting into them completely via `excludeMatches`.
- **Blacklist Mode ("Opt-In Off"):** WebAuthn runs normally everywhere *except* sites you add to your blocklist. AskNever injects **zero bytes of JavaScript** into any site not on your list.
- **Allow 10m:** Need to enroll or use a passkey once? Click **Allow 10m** in the toolbar — `alarms` automatically re-disables WebAuthn when you're done.

---

## Permissions & Privacy

Passkey nags live on login pages, so you *should* be skeptical of any extension that runs there:

| Permission | Why it's needed | What AskNever NEVER does |
| :--- | :--- | :--- |
| `scripting` | Dynamically register/unregister the single `MAIN`-world script via `registerContentScripts` | Never injects on allowed sites (`excludeMatches`) or unlisted sites in Blacklist mode |
| `storage` | Store your whitelist/blacklist locally in `storage.local` | Zero cloud sync, zero analytics, zero telemetry |
| `alarms` | Auto-expire **Allow 10m** temporary bypasses | — |
| `activeTab` | Display the current tab's hostname in the toolbar popup | Never tracks browsing history |
| `http://*/*`, `https://*/*` | Required by MV3 for `document_start` injection in Whitelist mode | Extension CSP enforces `connect-src 'none'` — **zero network access** |

See [SECURITY.md](./SECURITY.md) for the full threat model and audit checklist.

---

## Build & Install (Chrome, Firefox, Safari)

Requires Node.js `>= 22` (tested on Node `24`).

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
```

- **Chrome / Brave / Edge (`dist/chrome`):** Open `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `dist/chrome`.
- **Firefox (`dist/firefox`):** Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `dist/firefox/manifest.json` *(or run `npm run package` for `release/asknever-*-firefox.xpi`)*.
- **Safari — macOS & iOS (`dist/safari`):** On macOS with Xcode installed, run:
  ```bash
  ./scripts/build-safari.sh
  ```
  Then open `safari-xcode/AskNever/AskNever.xcodeproj` in Xcode to build and enable for macOS Safari and iOS/iPadOS Safari.

---

## Verifying Attestations & Reproducing Builds

Every tagged release uses **GitHub Immutable Releases**, **SLSA Build Provenance attestations** (`actions/attest-build-provenance`), SHA-pinned CI workflows, and **bit-for-bit deterministic** `.zip`/`.xpi` archives (zero timestamps, zero UID/GID metadata, sorted POSIX entries, unminified readable JS).

```bash
# 1. Verify the immutable release & SLSA provenance (example for v0.1.0)
gh release verify v0.1.0 -R aeharding/asknever
gh attestation verify asknever-0.1.0-firefox.xpi --repo aeharding/asknever --signer-workflow aeharding/asknever/.github/workflows/release.yml --source-ref refs/tags/v0.1.0 --deny-self-hosted-runners

# 2. Reproduce bit-for-bit locally and compare SHA-256
npm ci --ignore-scripts && SOURCE_DATE_EPOCH=$(git log -1 --pretty=%ct) npm run package && (cd release && sha256sum -c SHA256SUMS)
```

---

## Try It Live

Test on `https://www.passkeys.io`, `https://webauthn.io`, or the local probe bench:

```bash
python3 -m http.server 8080 -d test-page
```

---

## License

MIT — see [LICENSE](./LICENSE).
