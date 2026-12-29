# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.2.x` | Yes |

## Local-First Privacy & Security Model

X Kit is designed to run entirely inside your browser with no backend services:

- **Zero external `@require` dependencies**: the entire userscript is built from local modules in `src/` with no remote code loading.
- **Zero telemetry or analytics**: X Kit sends no usage metrics, crash reports, or browsing data to external servers.
- **Strict `@connect` host allowlist**: `GM_xmlhttpRequest` is restricted to the 5 X/Twitter hosts declared in the userscript header:
  - `api.x.com` and `api.twitter.com` — GraphQL requests for post metadata and media resolution.
  - `cdn.syndication.twimg.com` — optional fallback for public tweet metadata when GraphQL fails.
  - `pbs.twimg.com` — downloading original-resolution photos (`name=orig`).
  - `video.twimg.com` — downloading MP4 video and GIF streams.
- **Credential handling**: same-origin cookies (`ct0` / `gt`) are read per request in memory solely to attach standard X web headers (`x-csrf-token` / `x-guest-token`). Tokens and cookies are never stored, logged, exported, or sent to third-party domains.
- **Backup contents**: `x-kit-backup.json` exports only `xkit-prefs`, `xmd-plus-settings`, and `xmd-plus-history`. It never includes cookies, tokens, or File System Access directory handles (`xmd-save-handles-v1`).
- **Defense-in-depth**:
  - Zero `eval(` or `new Function(` anywhere in the built bundle (enforced by CI).
  - Strict HTTPS and hostname validation for media and GraphQL URLs.
  - Formula-injection neutralization on CSV exports.
  - HTML/unsafe-link sanitization on Markdown exports.
  - Strict Windows path validation before generating `explorer /select,"..."` commands.
  - Shadow DOM isolation (`#xkit-ui`) with text-node DOM rendering (`textContent`).

## Reporting a Vulnerability

Please **do not** disclose security vulnerabilities in public issues.

1. Use **GitHub Private Security Advisories** under the repository's **Security** tab (`Report a vulnerability`) if available.
2. Otherwise, open a brief issue asking for a private contact channel without posting exploit details or sensitive data.

Please include the affected X Kit version, browser and userscript manager version, and minimal reproduction steps.
