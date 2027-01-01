<div align="center">
  <img src="docs/assets/logo.svg" width="68" height="68" alt="X Kit logo" />
  <h1>X Kit</h1>
  <p>Local-first, zero-floating unified userscript for X (<code>x.com</code> / <code>twitter.com</code>)</p>
  <p>
    <a href="https://github.com/yJie05up/x-kit/releases/tag/v1.2.1"><img src="https://img.shields.io/badge/version-1.2.1-0f1419?style=flat-square" alt="Version 1.2.1" /></a>
    <a href="https://github.com/yJie05up/x-kit/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/yJie05up/x-kit/ci.yml?branch=main&style=flat-square&label=CI" alt="CI status" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f1419?style=flat-square" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/JavaScript%20%26%20CSS-0f1419?style=flat-square" alt="JavaScript & CSS" />
    <img src="https://img.shields.io/badge/dependencies-0-0f1419?style=flat-square" alt="Zero dependencies" />
    <img src="https://img.shields.io/badge/Tampermonkey%20%7C%20ScriptCat-1d9bf0?style=flat-square" alt="Tampermonkey | ScriptCat" />
  </p>
  <p>
    <a href="https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js"><img src="https://img.shields.io/badge/Install%20X%20Kit-One%20Click-0f1419?style=for-the-badge" alt="Install X Kit (one click)" /></a>
  </p>
  <p>
    <strong>English</strong> · <a href="docs/README.zh-CN.md">简体中文</a> · <a href="docs/README.ja.md">日本語</a> · <a href="docs/README.ko.md">한국어</a>
  </p>
</div>

X Kit (v1.2.1) is a local-only userscript for X (`x.com` / `twitter.com`) built for Tampermonkey and ScriptCat. It puts profile and bookmark ranking, Home timeline history, original media downloads, Markdown export, playback controls, and optional layout cleanup inside one Shadow DOM drawer (`#xkit-ui`) with no floating corner buttons.

All modules share one network hook (`fetch` and `XHR`), one SPA route observer, and zero external `@require` dependencies.

![Top Posts and Bookmarks drawer in Light theme](docs/assets/preview-top-light.png)

## Features

### Top Posts and Bookmarks

- Captures posts through X's GraphQL responses (`api.x.com` / `x.com`) with dual-layout DOM fallback.
- Includes an auto-scanner that pauses automatically on HTTP 429 rate limits.
- Ranks profile timelines and multi-author `/i/bookmarks` collections, including per-folder caches, by Heat (`Likes×1 + Reposts×3 + Quotes×3.5 + Bookmarks×2.5 + Replies×2 + Views×0.01`), Likes, Views, Reposts, Bookmarks, Replies, Engagement Rate, or Newest.
- Filters by time range, media type, reposts, replies, minimum likes, and keyword, with a shortcut to X advanced search for older posts.
- Exports rankings to CSV (including author column in Bookmarks mode), JSON, or Markdown, and queues **Batch save** downloads (5, 10, or 20 presets, capped at 30 posts per batch).

### Home Timeline Rewind

- Passively records posts scrolled past on `/home` into origin-scoped IndexedDB (`xkit-rewind-v1`, up to 3,000 items, with fallback key `xkit-rewind-items`).
- Supports CJK-aware search (ignores spacing differences across CJK text) plus Images, Videos, Quotes, and Reposts filters.
- Groups browsing sessions under sticky dividers and provides inline media download and Markdown export on each card.

![Home Timeline Rewind drawer in Dark theme](docs/assets/preview-rewind-dark.png)

### Original Media Downloader

- Downloads photos at original resolution (`name=orig`) and selects Best MP4 or Smallest MP4 for videos and GIFs.
- Bundles multi-media posts into ZIP archives using a built-in PKWARE STORE-mode encoder (zero external library, 128 MB cap per archive).
- Supports both a relative subfolder under the browser's Downloads directory (`GM_download`) and direct local folder writes via the File System Access API (`xmd-save-handles-v1`).
- Customizes filenames with `{user-name}`, `{user-id}`, `{date-time}`, `{status-id}`, `{file-type}`, and `{index}`, and skips already-saved items when enabled.

### Downloads Tab

- Filters tasks by **All**, **Active**, **History**, or **Failed**, with live search across filenames, authors, post IDs, and saved paths.
- Supports per-item **Cancel**, **Retry**, **Remove**, and **Re-download** (bypasses `skipSaved` for that single click).
- Uses a two-step **Clear records** confirmation that leaves active downloads running.
- Opens a **Locate** / **Preview** modal:
  - Authorized local folders (`xmd-save-handles-v1`): read-only disk check (`On disk`, `Missing on disk`, or `Permission needed`), inline image/video preview via `URL.createObjectURL` (revoked on close), copyable full path, and copyable `explorer /select,"..."` command (omitted if the path contains shell-special characters).
  - Browser Downloads subfolder: relative path copy and a `Ctrl+J` reminder.
- Exports the download ledger as Markdown, CSV, or JSON.

### Thread and Article to Markdown

- Converts DraftJS X Articles and contiguous self-threads (`TweetDetail` GraphQL with dual-layout DOM fallback) into Markdown suitable for note apps or LLM context.
- Adds `Copy MD` actions on Top cards, Rewind cards, and tweet action bars. Click to copy, or `Shift+Click` to download a `.md` file.

### Reading and Playback

All four modules run on the shared network hook and incremental observers with no polling timers.

| Module | Default | Behavior |
| --- | --- | --- |
| M1 Exact local date and time | On | Replaces relative timestamps with local time in one of four formats (`26/12/28(Mo) 21:16`, `2026-12-28 21:16`, `2026-12-28 21:16:05`, or `2026/12/28(Mo) 21:16`) and keeps a full `YYYY-MM-DD HH:MM:SS` tooltip. |
| M2 HLS max bitrate | On | Filters `.m3u8` master playlists to keep only the highest-`BANDWIDTH` variant (ties broken by resolution), keeping audio/subtitle tracks and leaving malformed playlists untouched. |
| M3 Uncropped timeline images | Off | Uses CSS `contain` so photos in the timeline display without cropping. |
| M4 Video playback controls | Off | Separate toggles to disable video auto-loop (also pausing immediate JS auto-replay) and auto-unmute videos on play while respecting manual mutes. |

### Clean Focus (Opt-in)

Every Clean Focus option starts off and applies immediately without modifying account settings:

- Hide promoted posts.
- Hide Trending, Grok (including inline `grokImgGen` and Grok action buttons), and Premium clutter.
- Hide the bottom-right Messages (DM) drawer.
- Warm `#fdfdf5` eye-care background (Light theme only).
- Wider 680px desktop timeline column at `>=1280px` viewport width (dialogs stay 600px).
- Default `/home` to the **Following** tab once per visit.

![Settings tab in Light theme](docs/assets/preview-settings-light.png)

## Native Anchors and Interface

- **Left navigation button (`#xkit-nav-btn`)**: sits above X's **More** button, switches automatically between labeled and icon-only layouts, and displays a monochrome counter badge while downloads run.
- **Profile header pill (`#xkit-profile-top-btn`)**: appears only on profile routes beside X's header controls and shows the captured post count when cached.
- **No floating overlays**: nothing sits over the bottom corners of the timeline.
- **Theme sync**: tracks X's `light`, `dim`, and `dark` themes on both page anchors and `#xkit-ui`.
- **Language switch**: English by default, with live `English / 简体中文` switching in **Settings**.

![X Kit architecture](docs/assets/architecture.png)

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+T` | Open **Top** / **Bookmarks** tab |
| `Alt+R` | Open **Rewind** tab |
| `Alt+D` | Open **Downloads** tab |
| `Alt+X` | Toggle drawer to the smart default tab |
| `Esc` | Close active modal or drawer |

Shortcuts do nothing while focus is inside X text inputs or composers, and key events inside `#xkit-ui` do not trigger X's global shortcuts.

## Installation

Tampermonkey is recommended; ScriptCat is also supported.

1. In **Microsoft Edge** (`edge://extensions/`) or **Google Chrome / Chromium** (`chrome://extensions/`), turn on **Developer mode**, and enable **Allow User Scripts** on the Tampermonkey (or ScriptCat) extension details page.
2. Click **[Install X Kit](https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js)**, or import `dist/x-kit.user.js` from Tampermonkey's **Utilities → Import from file** (or drag and drop the file onto the browser). Confirm **Install**.
3. If you save to the browser's default Downloads subfolder rather than an authorized local folder, set Tampermonkey **Settings → Config mode: Advanced → Downloads BETA → Download Mode: Browser API** so filenames follow your template.
4. Approve the `@connect` hosts when prompted (`api.x.com`, `api.twitter.com`, `cdn.syndication.twimg.com`, `pbs.twimg.com`, `video.twimg.com`) and reload `x.com`.

### Migrating Between ScriptCat and Tampermonkey

1. Open **X Kit → Settings → Migration & backup → Export backup** to save `x-kit-backup.json` (contains `xkit-prefs`, `xmd-plus-settings`, and `xmd-plus-history`).
2. Install `dist/x-kit.user.js` in the target userscript manager and disable or remove the old copy so hooks do not duplicate.
3. Reload `x.com` and run **Import backup** in Settings. Authorized folders (`xmd-save-handles-v1`), Rewind history (`xkit-rewind-v1`), and Top/Bookmarks caches (`xkit-top-v1`) stay in `x.com` IndexedDB and remain intact.

## Storage Keys

| Key / Store | Contents |
| --- | --- |
| `xkit-prefs` | Language, module toggles, Reading and Playback settings, date format, Clean Focus toggles, last tab, Top Posts preferences |
| `xmd-plus-settings` | Filename template, concurrency, video quality, save folder, ZIP flag, history flags |
| `xmd-plus-history` | Completed media download ledger (latest 2,000 records) |
| `xmd-plus-query` | Cached GraphQL `TweetResultByRestId` / `TweetDetail` query template |
| `xmd-save-handles-v1` (IndexedDB) | Authorized File System Access directory handle for direct local writes |
| `xkit-rewind-v1` (IndexedDB) | Home timeline Rewind history (up to 3,000 posts; fallback key `xkit-rewind-items`) |
| `xkit-top-v1` (IndexedDB) | Cached profile, `__bookmarks__`, and per-folder `__bookmarks__:<folderId>` posts (up to 5,000 per key; slimmed 200-item `sessionStorage` fallback `xtp_cache_v1:*`) |

## Development

Requires **Node.js >= 20** (zero `npm install` needed).

```bash
npm run verify   # runs build + test + bench

# Individual scripts
npm run build    # or: node tools/build.mjs
npm test         # or: node --test tests/*.test.cjs
npm run bench    # or: node tests/perf-bench.mjs
```

`node tools/build.mjs` bundles the modules into `dist/x-kit.user.js` and checks syntax with `vm.Script`.

See also: [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security Policy](SECURITY.md)

## Disclaimer

X Kit is an independent, local-only browser tool. It is not affiliated with or endorsed by X Corp. All storage, parsing, ZIP packing, and exports run locally in your browser; the script sends no data to external servers. You are responsible for respecting creator copyrights and platform rate limits.

## License

MIT License — Copyright (c) 2026 yJie05up. See [LICENSE](LICENSE).
