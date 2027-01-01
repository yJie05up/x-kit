# Contributing to X Kit

Thanks for considering a contribution to X Kit!

## Prerequisites

- **Node.js >= 20** (no `npm install` needed — X Kit has zero runtime and dev dependencies).

## Repository Layout

```text
src/
  *.cjs            Pure zero-dependency factory modules
  app.js           Shared hooks, state controllers, Shadow DOM UI, and orchestration
  xkit-theme.css   Page CSS and Shadow DOM CSS separated by /* SHADOW */
tools/
  build.mjs        Bundles src/ into dist/x-kit.user.js and updates dist/build-manifest.json
tests/
  *.test.cjs       Unit tests executed with Node's built-in test runner
  perf-bench.mjs   Parser, ranking, search, and scanner performance benchmark
  xkit-browser-check.mjs  Playwright end-to-end verification harness (run in CI)
dist/
  x-kit.user.js    Generated single-file userscript bundle
  build-manifest.json  Version, CSS byte counts, and SHA-256 checksums
docs/
  README.*.md      Localized documentation (zh-CN, ja, ko)
  assets/          Screenshots, logo, social preview, and architecture diagram
```

## Module Contract

- Every file in `src/*.cjs` exports a single factory function via a trailing `module.exports = ...;` line so `tools/build.mjs` can strip it cleanly and inline all modules inside one userscript closure.
- Keep zero external `@require` dependencies and zero `eval(` / `new Function(`.
- Keep English (`en`) and Simplified Chinese (`zh`) keys strictly aligned in `src/i18n.cjs`.
- Keep all data storage and processing strictly local to the browser.

## Development Workflow

```bash
# Rebuild dist/x-kit.user.js and dist/build-manifest.json (checks syntax with vm.Script)
npm run build

# Run the unit test suite (node --test tests/*.test.cjs)
npm test

# Run performance benchmarks
npm run bench

# Run build + tests + benchmarks in one command
npm run verify
```

### Browser Verification

CI runs `tests/xkit-browser-check.mjs` on every push to `main` and every pull request. Locally, point the harness at a Playwright / browser installation via environment variables:

```bash
XKIT_PLAYWRIGHT_ENTRY=playwright-core \
XKIT_BROWSER_PATH=/path/to/chromium-or-edge \
node tests/xkit-browser-check.mjs
```

On Linux, `XKIT_PLAYWRIGHT_ENTRY` must be the Playwright **entry file**, not the package directory. The harness loads Playwright with ESM `import()`, and Node rejects a directory path (`ERR_UNSUPPORTED_DIR_IMPORT`). Keep Playwright outside the repository so the tree stays zero-dependency. CI pins `playwright-core@1.66.1` and uses `index.mjs`:

```bash
# Install the same pinned playwright-core CI uses, outside the repo.
npm install --prefix /tmp/xkit-playwright --no-fund --no-audit playwright-core@1.66.1

XKIT_PLAYWRIGHT_ENTRY=/tmp/xkit-playwright/node_modules/playwright-core/index.mjs \
XKIT_BROWSER_PATH=/usr/bin/google-chrome \
node tests/xkit-browser-check.mjs
```

## Pull Request Checklist

- [ ] Changes stay focused and follow the pure-factory module contract.
- [ ] `npm run verify` passes locally.
- [ ] `dist/x-kit.user.js` and `dist/build-manifest.json` are rebuilt and committed if `src/` or `LICENSE` changed.
- [ ] `en` and `zh` dictionary keys in `src/i18n.cjs` have full parity (when adding/changing UI copy).
- [ ] Unit tests in `tests/*.test.cjs` cover new behavior or bug fixes.
- [ ] Relevant README / `CHANGELOG.md` entries are updated when user-facing behavior changes.
