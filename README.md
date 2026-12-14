<p align="center">
  <img src="./assets/icon.png" alt="AskNever logo" width="84" height="84" />
</p>

<h1 align="center">AskNever</h1>

<p align="center">
  <strong>I decide when and where to use passkeys. Not you.</strong><br/>
  Stop passkey enrollment nags at the WebAuthn API layer — Chrome, Firefox, and Safari.
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/ppjejbkdbifdkhndflncgdpcnjgnidhj"><img src="./assets/badges/chrome-web-store.svg" alt="Available in the Chrome Web Store" height="44" /></a>
  &nbsp;
  <a href="https://addons.mozilla.org/firefox/addon/asknever/"><img src="./assets/badges/firefox-addons.svg" alt="Get the Add-on for Firefox" height="44" /></a>
  &nbsp;
  <a href="https://apps.apple.com/app/id6843465397"><img src="./assets/badges/app-store.svg" alt="Download on the App Store (macOS & iOS)" height="44" /></a>
</p>
<p align="center">
  <sub>Safari for iOS is live on the App Store; macOS is currently awaiting App Review.</sub>
</p>

---

Passkeys are great. What's exhausting is every login ambushing you with *"Create a passkey!"* modals where the only way out is **"Ask me later."**

**AskNever** disables the browser's WebAuthn API on sites you haven't opted into. No CSS hacks, no content blocking, no brittle site lists — sites simply see a browser where WebAuthn is unsupported until *you* allow them.

## Highlights

- **API-level, zero content blocking:** Never touches DOM, HTML, or CSS.
- **Whitelist or Blacklist:** Default off everywhere (*Whitelist*) or silence specific naggers (*Blacklist*), with exact-host or `*.domain` rules and JSON import/export.
- **Allow 10m:** Unlock WebAuthn for 10 minutes when *you* choose to enroll a passkey — auto-re-locks when you're done.
- **Stealthy & auditable:** ~115 lines of injected JS, zero runtime deps, zero network calls (`connect-src 'none'`), and zero extension strings or globals exposed to pages.
- **Cross-browser from day one:** Builds for **Chrome**, **Firefox**, and **Safari (macOS + iOS)**.

## How It Works

- Turns off `window.PublicKeyCredential` and rejects passkey requests with a standard `NotSupportedError` before a page loads (regular passwords and non-passkey logins are untouched).
- Uses your browser's built-in site matching (`excludeMatches` / `matches`), so **zero code runs** on allowed sites (Whitelist) or unlisted sites (Blacklist).

## Privacy & Permissions

- **Zero tracking, zero network access:** AskNever never reads passwords, page content, cookies, or history, and is blocked from making any network calls (`connect-src 'none'`).
- **Why the browser asks for *"all websites"* access:** To turn off passkey prompts before a login page finishes loading in Whitelist mode, browsers require site access permission — even though AskNever never reads the page itself.
- **100% local:** Your site lists stay on your device. Full threat model and audit checklist in [SECURITY.md](./SECURITY.md).

## Install

- **Chrome / Brave / Edge:** [Chrome Web Store](https://chromewebstore.google.com/detail/ppjejbkdbifdkhndflncgdpcnjgnidhj)
- **Firefox (Desktop & Android):** [Firefox Add-ons (AMO)](https://addons.mozilla.org/firefox/addon/asknever/)
- **Safari (macOS & iOS):** [Apple App Store](https://apps.apple.com/app/id6843465397) *(iOS live; macOS awaiting App Review — requires Safari 26+ for Whitelist `excludeMatches`)*

### Build from Source

```bash
npm ci --ignore-scripts && npm run build
```

- **Chrome / Brave / Edge:** `chrome://extensions` → **Developer mode** → **Load unpacked** → `dist/chrome`
- **Firefox:** `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → `dist/firefox/manifest.json` *(or package `release/*.xpi` with `npm run package`)*
- **Safari (macOS & iOS):** Run `./scripts/build-safari.sh` on macOS and build `safari-xcode/AskNever/AskNever.xcodeproj` in Xcode *(requires Safari 26+ for Whitelist `excludeMatches`; Safari 18 supports Blacklist mode)*.

## Verify & Audit

Releases are **immutable**, **SLSA-attested**, and **bit-for-bit reproducible** (`npm run verify:repro`):

```bash
# 1. Verify the immutable GitHub release & SLSA provenance of CONTENT_SHA256SUMS
gh release verify v0.1.0 -R aeharding/asknever
gh release download v0.1.0 -R aeharding/asknever -p CONTENT_SHA256SUMS -O /tmp/CONTENT_SHA256SUMS
gh attestation verify /tmp/CONTENT_SHA256SUMS --repo aeharding/asknever --signer-workflow aeharding/asknever/.github/workflows/release.yml --source-ref refs/tags/v0.1.0 --deny-self-hosted-runners

# 2. Audit an installed Firefox .xpi against the attested CONTENT_SHA256SUMS
rm -rf /tmp/audit/firefox && mkdir -p /tmp/audit/firefox && unzip -q /path/to/asknever@harding.dev.xpi -d /tmp/audit/firefox && (cd /tmp/audit && grep '  firefox/' /tmp/CONTENT_SHA256SUMS | sha256sum -c -)

# 3. Reproduce the exact release archives locally and compare against GitHub's SHA256SUMS
gh release download v0.1.0 -R aeharding/asknever -p SHA256SUMS -O /tmp/release.SHA256SUMS && npm ci --ignore-scripts && SOURCE_DATE_EPOCH=$(git log -1 --pretty=%ct) npm run package && (cd release && sha256sum -c /tmp/release.SHA256SUMS)
```

## Test Bench

Try it live on `https://www.passkeys.io`, `https://webauthn.io`, or the bundled local bench (`python3 -m http.server 8080 -d test-page`).

## A Note to Browser Extension Stores

Browser extensions run with terrifying privileges on every login and banking page you visit — yet Chrome Web Store, Mozilla AMO, and Apple still have zero native SLSA/Sigstore build provenance. npm and PyPI solved this already. Let developers pin a CI signer workflow so users don't have to trust upload cookies and manual hash diffs. It's 2026. *"Trust me bro"*? Are you fucking kidding me?

## License

[MIT](./LICENSE)
