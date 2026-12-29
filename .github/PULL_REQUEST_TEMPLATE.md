## Summary

<!-- Briefly describe what this PR changes and why. -->

## Related Issue

<!-- e.g. Fixes #123 -->

## Verification Checklist

- [ ] `npm run verify` passes locally (`build`, `test`, and `bench`).
- [ ] `dist/x-kit.user.js` and `dist/build-manifest.json` are rebuilt and committed if `src/` or `LICENSE` changed.
- [ ] Zero external `@require` dependencies and zero `eval(` / `new Function(`.
- [ ] English (`en`) and Simplified Chinese (`zh`) keys stay aligned in `src/i18n.cjs` (if UI text changed).
- [ ] Unit tests in `tests/*.test.cjs` added or updated where applicable.
- [ ] Relevant documentation (`README.md`, `docs/README.*.md`, `CHANGELOG.md`) updated if user-facing behavior changed.
