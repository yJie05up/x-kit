# Changelog

All notable changes to X Kit will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.1] - 2027-01-01

Patch release after `v1.2.0`. Includes the tweet action-bar icon fix that landed on `main` without a version bump, and corrects three ranking/download mismatches.

### Fixed

- **Action-bar icons**: Align tweet action-bar download and Markdown icons with X 20px geometry and native SVGs.
- **Video quality**: Remove the **Current stream** option. Saved settings or imported backups with `quality: "current"` are treated as **Best MP4** and do not error.
- **Bookmark folders**: Cache, scan, rank, clear, and export each `/i/bookmarks/<folderId>` separately. **All bookmarks** continues to use the existing `__bookmarks__` cache. Clearing all Top caches also deletes per-folder keys.
- **Likes tab**: Hide the profile **Top** button on `/<user>/likes`. Shortcuts and other Top entry points show a not-supported notice instead of an empty ranking list. Likes routes remain recognized for a future dedicated ranking.

## [1.2.0] - 2026-12-29

Initial public release of **X Kit**, a local-only, zero-dependency unified userscript for X (`x.com` / `twitter.com`) supporting Tampermonkey and ScriptCat.

### Added

- **Top Posts & Bookmarks**
  - Captures timeline posts from X GraphQL responses (`api.x.com` / `x.com`) with dual-layout DOM fallback (`article[data-testid="tweet"]` and `div[role="article"][data-href]`).
  - Auto-scanner with automatic pause on HTTP 429 rate limits.
  - Multi-author `/i/bookmarks` mode and ranking by Heat (`Likes×1 + Reposts×3 + Quotes×3.5 + Bookmarks×2.5 + Replies×2 + Views×0.01`), Likes, Views, Reposts, Bookmarks, Replies, Engagement Rate, or Newest.
  - Filters by time range, media type, reposts, replies, minimum likes, and keyword, plus an X advanced search shortcut for older posts.
  - Exports rankings to CSV (with formula neutralization and Author column in Bookmarks mode), JSON, or Markdown, and supports **Batch save** (5, 10, or 20 presets; capped at 30 posts per batch).
- **Home Timeline Rewind**
  - Passively records posts scrolled past on `/home` into origin-scoped IndexedDB (`xkit-rewind-v1`, up to 3,000 items, with fallback key `xkit-rewind-items`).
  - CJK-aware search (ignores spacing differences across CJK text), media/quote/repost filters, sticky session dividers, and per-card media download and Markdown actions.
- **Original Media Downloader**
  - Fetches photos at original resolution (`name=orig`) and selects Best MP4, Smallest MP4, or Current stream for videos and GIFs.
  - Built-in PKWARE STORE-mode ZIP encoder (zero external library, UTF-8 filename flag `0x0800`, CRC-32 verification, 128 MB cap per archive).
  - Supports relative subfolders under the browser Downloads directory (`GM_download`) and direct local folder writes via the File System Access API (`xmd-save-handles-v1`).
  - Customizable filename templates (`{user-name}`, `{user-id}`, `{date-time}`, `{status-id}`, `{file-type}`, `{index}`) with optional duplicate skipping.
- **Downloads Tab**
  - Filters tasks by **All**, **Active**, **History**, or **Failed**, with live search across filenames, authors, post IDs, and saved paths.
  - Per-item **Cancel**, **Retry**, **Remove**, and **Re-download** (bypasses `skipSaved` for that click), plus two-step **Clear records** confirmation.
  - **Locate** / **Preview** modal with read-only disk checks, inline image/video preview via `URL.createObjectURL` (revoked on close), path copy, and sanitized `explorer /select,"..."` command copy.
  - Exports download history to Markdown, CSV, or JSON.
- **Thread & Article to Markdown**
  - Converts DraftJS X Articles and contiguous self-threads (`TweetDetail` GraphQL with dual-layout DOM fallback) into sanitized Markdown.
  - Adds `Copy MD` actions on Top cards, Rewind cards, and tweet action bars (`Click` to copy, `Shift+Click` to download `.md`).
- **Reading & Playback Enhancements (M1–M4)**
  - **M1**: Exact local date & time replacement (default on) with 4 formats and `YYYY-MM-DD HH:MM:SS` tooltip.
  - **M2**: HLS `.m3u8` master playlist max-bitrate selector (default on), preserving audio/subtitle tracks and leaving malformed playlists untouched.
  - **M3**: Uncropped timeline images via CSS `contain` (default off).
  - **M4**: Independent toggles to disable video auto-loop and auto-unmute videos on play while respecting manual mutes (default off).
- **Clean Focus (Opt-in)**
  - Off by default: hide promoted posts, Trending/Grok/Premium clutter, and bottom-right Messages (DM) drawer; warm `#fdfdf5` Light-mode background; 680px wide desktop timeline column (`>=1280px`); default `/home` to Following once per visit.
- **Native Zero-Floating UI & Portability**
  - Single shared `fetch` / `XHR` hook, single SPA route observer, single incremental `MutationObserver`, and Shadow DOM drawer (`#xkit-ui`) with automatic `light` / `dim` / `dark` theme sync.
  - Left navigation button (`#xkit-nav-btn`), profile header pill (`#xkit-profile-top-btn`), keyboard shortcuts (`Alt+T`, `Alt+R`, `Alt+D`, `Alt+X`, `Esc`), and live `English / 简体中文` language switching.
  - JSON backup export/import (`x-kit-backup.json`) for migrating preferences and download history between Tampermonkey and ScriptCat.
