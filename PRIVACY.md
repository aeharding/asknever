# Privacy Policy — AskNever

**Effective Date:** December 5, 2026

AskNever does **not** collect, transmit, sell, or share any personal data, browsing history, credentials, cookies, or telemetry.

## What AskNever Stores Locally
AskNever stores only your extension preferences locally on your device using your browser's built-in `storage.local` API:
- Enabled/disabled state
- List mode (`whitelist` or `blacklist`)
- Your domain rules and active 10-minute temporary allow timestamps

This data never leaves your browser unless you manually click **Export JSON**.

## Network Access & Permissions
- **Zero network requests:** AskNever makes zero outbound network calls, enforced via Content Security Policy (`connect-src 'none'`).
- **Zero page inspection:** AskNever never reads page DOM content, form inputs, passwords, cookies, or `localStorage`. Site access (`http://*/*`, `https://*/*`) is used solely to register/unregister a minimal `MAIN`-world script that disables the WebAuthn API on non-allowed origins.

## Contact
Questions or privacy inquiries: https://github.com/aeharding/asknever/issues
