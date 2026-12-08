# Overview

[English README](README.md) · [中文 README](README_CN.md) · [Changelog](CHANGELOG.md)

## How it works and where data goes

`Paseo daemon` → `plugin launcher` → `zcode-acp-server` → `ZCode`

1. Paseo bundles `index.server.ts`. The plugin registers the ACP provider and a
   separate Usage source. The managed install pins `zcode-acp-server@0.109.0`
   (Apache-2.0) and patches three account and model modules. Before launch, the
   plugin verifies the bridge version and the SHA-256 hashes of all three modules.
2. The plugin probes Node.js ≥ 22.19.0 for `node:sqlite` and
   `node:worker_threads`, looks for the ZCode CLI, and writes a launcher under
   `~/.paseo/plugin-launch/`. The bridge runs in local ACP mode. ZCode handles
   inference, tools, and session storage. Replay reads active saved sessions
   without soft-deleting them. Previously soft-deleted sessions stay deleted.
3. The Usage source reads the active account from ZCode's `setting.json`,
   `provider_config.json`, and `credentials.json`. It supports legacy
   `config.json` and manual API keys. Credential access is read-only. The daemon
   may need permission to read ZCode's OS keyring entry for encrypted credentials.
4. Usage sends quota GET requests only to the official origins
   `https://open.bigmodel.cn` or `https://api.z.ai`. For supported individual
   Coding Plan OAuth accounts, it can read account, organization, project, and key
   metadata from the official account origins `https://bigmodel.cn` or
   `https://api.z.ai`. It sends a POST to issue a short-lived project access token
   (PAT) for an existing project key and uses it for the quota GET. It creates
   neither projects nor keys. Usage rejects redirects and discards a refresh if
   the active account or credentials change.

The bridge can make an anonymous workflow configuration request with its version
and platform. Its optional remote access mode is separate from the local ACP mode.

## Source layout

This layout ships with `v0.4.1`. [Changelog](CHANGELOG.md#041-2026-12-08)

| Path | Role |
| --- | --- |
| `index.server.ts` | Thin Paseo entry that re-exports `server/plugin.ts`. |
| `server/plugin.ts` | Registers the provider and Usage source. |
| `server/provider/` | Node and bridge discovery, launch, and model catalog cache keys. |
| `server/accounts/` | Active account selection, read-only credentials, and account requests. |
| `server/usage/` | Usage registration, quota requests, and quota parsing. |
| `test/` | Integration tests and isolated subprocess fixtures. Unit tests sit beside their modules under `server/`. |
| `scripts/` | Bridge patching, source packaging, and live smoke checks. |
| `vite.config.ts` | Shared Vite+ and Vitest configuration. |

Unofficial integration. Not affiliated with or endorsed by Zhipu AI / Z.ai.
