# Changelog

## 0.4.1 (2026-12-08)

This release ships the `server/` module layout, typed Vitest suite, and shared CI checks. [Compare v0.4.0…v0.4.1](https://github.com/lianxin255/paseo-plugin-zcode/compare/v0.4.0...v0.4.1)

### Changes

- Refresh the English and Chinese READMEs with project badges, quick-start instructions, and expandable installation and troubleshooting details. Keep the implementation overview separate.
- Keep `index.server.ts` thin and split the runtime into provider, account, and usage modules. Source packaging follows the new layout. [Architecture commit](https://github.com/lianxin255/paseo-plugin-zcode/commit/3c2fb351e239b0f88c136036ee6804a26270ff62)
- Move regression tests to typed `*.test.ts` files beside modules or under `test/`, keeping subprocess fixtures isolated. A regression test checks that production imports stay within Paseo's supported module directories and exclude tests.
- Add test discovery and a shared CI command through Vite+ and `vite.config.ts`. GitHub Actions runs the same checks, and the repository recommends the Vitest VS Code extension.

### Validation

- Local macOS checks for `0.4.1` passed lint, strict typechecking, and all 82 Vitest tests across eight files.
- Ubuntu CI on the refactor commit passed lint and strict typechecking. Across eight files, 81 tests passed and one macOS-only test was skipped. [CI run for `3c2fb35`](https://github.com/lianxin255/paseo-plugin-zcode/actions/runs/48060324680)
- An isolated run using the compiler and bundle evaluator shipped with Paseo `0.20.2` verified bundling and registration of the provider and Usage source, plus a quota refresh with synthetic accounts and mocked requests.

### Known limits

- The release bump updates only version metadata for the root package in `package-lock.json`. Dependency resolutions remain unchanged from `v0.4.0`, whose production audit recorded five high-severity findings in transitive dependencies of the upstream bridge.
- The last live account checks were on macOS with `0.4.0-beta.1`. The new layout has yet to receive live account end-to-end testing. Windows and Linux end-to-end checks remain pending.

## 0.4.0 (2026-12-08)

Stable release of `0.4.0-beta.1` with the same runtime code and dependencies. See the [v0.4.0 README](https://github.com/lianxin255/paseo-plugin-zcode/blob/v0.4.0/README.md) for installation and upgrades.

- The `npm run check` rerun for `0.4.0` passed lint, typecheck, and all 81 Vitest tests across seven files.
- macOS live checks were performed on `0.4.0-beta.1` with Paseo `0.20.2` and ZCode `4.8.9`, covering the Usage card, the entitled Flash model, and saved session replay. Windows and Linux end-to-end checks remain pending.
- The release audit recorded five high-severity production findings in transitive dependencies of the upstream bridge.

## 0.4.0-beta.1 (2026-12-08)

This beta requires Paseo `0.16.0` or later and Node.js `22.19.0` or later on the daemon host. We recommend Paseo `0.20.2`. For installation, upgrades, and the source archive, see the [v0.4.0-beta.1 README](https://github.com/lianxin255/paseo-plugin-zcode/blob/v0.4.0-beta.1/README.md).

### Fixes

- Reopening an existing ZCode agent restores its saved conversation through the ACP history replay fix shipped in Paseo `0.13`. [Issue #2](https://github.com/lianxin255/paseo-plugin-zcode/issues/2) · [Paseo PR #7717](https://github.com/getpaseo/paseo/pull/7717)
- A failed ACP tool with no error output no longer prevents Paseo from displaying the rest of the agent history. This host fix shipped in Paseo `0.16`. [Issue #5](https://github.com/lianxin255/paseo-plugin-zcode/issues/5) · [Paseo PR #9467](https://github.com/getpaseo/paseo/pull/9467)
- Support model discovery and the Usage card for newer individual Coding Plan OAuth logins. The picker shows models the selected account can use, including Flash when offered for that account. [Issue #4](https://github.com/lianxin255/paseo-plugin-zcode/issues/4)
- Recognize five-hour and weekly `CREDIT_LIMIT` quota windows while preserving existing quota IDs. Thanks to @nistream for the fix and regression cases incorporated from [PR #3](https://github.com/lianxin255/paseo-plugin-zcode/pull/3).

### Installation and development

- Pin `zcode-acp-server` to `0.109.0` and the Paseo development SDK to `0.20.2`. Installation applies the account and model guard to three bridge modules. The launcher checks the bridge version and module hashes before using it.
- Run lint, typecheck, and Vitest together with `npm run check`. The Vite+ toolchain runs regression tests directly against source and preserves child-process isolation for bridge tests. Paseo continues to handle the production TypeScript entry.
- Release assets include `.zip` and `.tar.gz` source archives from the committed release, a changelog, `release-manifest.json`, and `SHA256SUMS`. Installing from an archive requires npm registry access for the runtime dependencies.

### Validation and known limits

- After a clean development install, `npm run check` passed lint, typecheck, and all 81 Vitest tests across seven files.
- On macOS with Paseo `0.20.2` and ZCode `4.8.9`, live checks verified the Usage card, the entitled Flash model, and replay of a saved session. This beta has not had end-to-end checks on Windows or Linux.
- History replay covers saved sessions that remain active in ZCode. Previously soft-deleted sessions remain deleted.
- The beta audit recorded 11 findings in the full dependency tree (2 moderate, 9 high). The production audit recorded five high-severity findings in transitive dependencies of the upstream bridge.
