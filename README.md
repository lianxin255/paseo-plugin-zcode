<p align="center">
  <img src="icon.svg" alt="ZCode icon" width="72" height="72">
</p>
<h1 align="center">ZCode for Paseo</h1>
<p align="center">Run ZCode agents and track your GLM Coding Plan usage in Paseo.</p>

<p align="center">
  <a href="https://github.com/lianxin255/paseo-plugin-zcode/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/lianxin255/paseo-plugin-zcode/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI on main"></a>
  <a href="https://github.com/lianxin255/paseo-plugin-zcode/releases/latest"><img src="https://img.shields.io/github/v/release/lianxin255/paseo-plugin-zcode" alt="Latest GitHub release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/lianxin255/paseo-plugin-zcode" alt="MIT license"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README_CN.md">中文</a> ·
  <a href="OVERVIEW.md">Overview</a> · <a href="CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/lianxin255/paseo-plugin-zcode/releases">Releases</a>
</p>

> **Stable release `v0.4.1`** requires **Paseo ≥ 0.16.0** and **Node.js ≥ 22.19.0** on the daemon host. Paseo `0.20.2` is recommended.

## Features

- **ZCode provider.** Use Z.ai's GLM coding agent in Paseo with streaming, Plan / Build / Edit / Guarded / Yolo modes, permission prompts, session resume, and model and thinking catalogs over the standard Agent Client Protocol (ACP).
- **GLM Coding Plan quotas.** See the active account's quota windows and reset times in **Usage** and `paseo usage`. Supports official individual Coding Plan OAuth accounts, supported API key setups, and legacy ZCode configurations.
- **Use your existing sign-in.** ZCode manages authentication, tools, models, and saved conversations. Paseo needs no separate API key.

Managed installs and updates skip npm lifecycle scripts and apply the account and model guard to `zcode-acp-server@0.109.0`. The launcher requires the pinned version and matching patch hashes. Quota requests go only to official origins. [How it works and where data goes](OVERVIEW.md#how-it-works-and-where-data-goes)

## Quick Start

On the daemon host, install and sign in to ZCode (desktop app or CLI) and make sure npm can reach its registry. Enable plugins with `"pluginsEnabled": true` at the root of `~/.paseo/config.json`, then run `paseo reload`. The registry plugin `supermomonga/zcode-provider` also registers the `zcode` ID; choose one of these providers before installing.

For a fresh install of `v0.4.1`, select its Git tag:

```bash
paseo plugin install git:lianxin255/paseo-plugin-zcode --ref v0.4.1
paseo plugin ls                   # expect: paseo-plugin-zcode  running
paseo provider diagnostic zcode   # expect: Status Ready, model list
```

Then try the provider:

```bash
paseo run --provider zcode "Fix the failing test"
```

![ZCode usage card in Paseo](images/zcode-usage-card.png)

For a registry install, run `paseo plugin add lianxin255/zcode`. The registry may offer an older version than `v0.4.1`. [Paseo plugin registry](https://paseo.sh/plugins)

<details>
<summary>Install from a source archive or local checkout</summary>

Download the [ZIP](https://github.com/lianxin255/paseo-plugin-zcode/releases/download/v0.4.1/paseo-plugin-zcode-0.4.1.zip) or [TAR.GZ](https://github.com/lianxin255/paseo-plugin-zcode/releases/download/v0.4.1/paseo-plugin-zcode-0.4.1.tar.gz). Each includes source and a lockfile. Installing runtime dependencies still requires npm registry access.

On the daemon host, extract the files into `~/.paseo/plugins/paseo-plugin-zcode/local-v0.4.1/checkout`, with `paseo-plugin.json` directly in `checkout`. The launcher looks for the bridge in that checkout's `node_modules`. You can also clone the tag into the same directory:

```bash
git clone --branch v0.4.1 --single-branch https://github.com/lianxin255/paseo-plugin-zcode.git "$HOME/.paseo/plugins/paseo-plugin-zcode/local-v0.4.1/checkout"
```

From the directory containing `paseo-plugin.json`, apply the bridge patch explicitly before installing the directory in Paseo:

```bash
npm ci --omit=dev --ignore-scripts
node scripts/patch-zcode-acp.mjs
paseo plugin install "$PWD"
paseo provider diagnostic zcode
```

</details>

## Upgrade

Bring the daemon up to Paseo `0.16.0` or later first. Use the upgrade path for your existing installation. A second `plugin install` with the same plugin ID will fail.

- **Git source.** On Paseo `0.20.2`, run `paseo plugin update paseo-plugin-zcode --ref v0.4.1`.
- **Registry source.** Run `paseo plugin update paseo-plugin-zcode` to see the version offered by the registry.
- **Local directory.** Back up the configured directory and replace its contents with the `v0.4.1` source at the same path. Run the two bridge preparation commands above in the `checkout` layout. If the configured path differs, prepare a copy of the source in that layout so the launcher can find the patched bridge. Apply the update with `paseo plugin reload paseo-plugin-zcode`.

Upgrades keep ZCode's sign-in and saved conversations. Keep the previous source revision or directory backup if you need to roll back.

## Configuration and Troubleshooting

The plugin detects `/Applications/ZCode.app` on macOS, `%LOCALAPPDATA%\Programs\ZCode` on Windows, and a `zcode` entry on `PATH` that resolves to a `.cjs` or `.js` file. For a custom location, set `agents.providers.zcode.env.ZCODE_BIN` in `~/.paseo/config.json`:

```json
{
  "agents": {
    "providers": {
      "zcode": {
        "env": { "ZCODE_BIN": "D:\\Tools\\ZCode\\resources\\glm\\zcode.cjs" }
      }
    }
  }
}
```

The daemon also applies `command` overrides (`replace` or `append`) for the bridge launch. Run `paseo reload` after editing. Use `paseo provider diagnostic zcode` to see the selected bridge version and Node binary, and whether the `ZCODE_BIN` override took effect.

<details>
<summary>Troubleshooting</summary>

| Symptom | Cause and fix |
| --- | --- |
| `paseo plugin ls` shows an error | Run `paseo plugin logs paseo-plugin-zcode`. Check Paseo, Node and npm registry access on the daemon host. |
| `Failed to create agent: Internal error` | Check `~/.zcode/cli/log/zcode-acp-<date>.log`. If it says `无法定位 CLI ZCode Built-in Provider Config`, set `agents.providers.zcode.env.ZCODE_BIN` to the actual `zcode.cjs`. |
| No patched bridge found | Check that both bridge preparation commands succeeded for the installed release. A stock global bridge cannot pass the guard. |
| Node is too old | Install Node.js ≥ 22.19.0 on the daemon host and check the selected binary. The plugin probes `node:sqlite` and `node:worker_threads`. |
| Usage card is missing or unavailable | Check the active official Coding Plan account and its existing project key. If macOS prompts for access to ZCode's keychain entry, authorize Paseo only if you trust this installation. Custom endpoints are excluded from quota requests. |
| First session is slow | ZCode discovers skills and plugins at startup. The ACP handshake window is 180 seconds. |

</details>

**Platform checks.** The latest live account checks used `v0.4.0-beta.1` on macOS with Paseo `0.20.2` and ZCode `4.8.9`. They verified the Usage card, the Flash model for an eligible account, and replay of a saved session. Stable `v0.4.0` shipped the same runtime code. The `v0.4.1` layout was validated with Paseo's compiler and bundle evaluator using synthetic accounts. Live account end-to-end checks are still pending for this layout and for Linux and Windows. The launcher needs no shell on either platform. For known limitations and upstream audit findings, see the [release notes](https://github.com/lianxin255/paseo-plugin-zcode/releases/tag/v0.4.1).

## Development

Starting with `v0.4.1`, runtime code lives under `server/`, with typed regression tests and a shared CI command. [Changelog](CHANGELOG.md#041-2026-12-08)

The development toolchain uses Vite+ `1.9.0` (Vitest `5.1.2`, Vite `8.4`) with Node.js `^22.19.0 || ^24.11.0 || >=26.0.0`. In the source checkout:

```bash
npm ci --ignore-scripts
node scripts/patch-zcode-acp.mjs
```

| Command | Purpose |
| --- | --- |
| `npm run check` / `npm run ci` | Run lint, strict typechecking and Vitest. GitHub Actions runs `npm run ci`. |
| `npm run lint` / `npm run typecheck` | Run lint or typechecking separately. |
| `npm test` | Run the Vitest regression suite once. |
| `npm run test:list` | List tests discovered by Vitest. |
| `npm run test:watch` | Watch for changes and rerun affected tests. |

```text
index.server.ts        Paseo entry, re-exports server/plugin.ts
server/
  plugin.ts            Provider and usage source registration
  provider/            Node/bridge discovery, launcher and catalog cache
  accounts/            Credential reading, account selection and requests
  usage/               Quota parsing and usage source
  **/*.test.ts         Colocated unit and registration tests
test/                  ACP, bridge patch, model and launch integration tests
  fixtures/            Isolated subprocess data and probes
scripts/               Bridge patch, source packaging and live smoke tools
vite.config.ts         Shared Vite+ and Vitest configuration
```

Vitest discovers `server/**/*.test.ts` and `test/**/*.test.ts` through `vite.config.ts` and uses `vite-plus/test`. The recommended VS Code extension `vitest.explorer` uses that configuration in the Testing panel. Paseo bundles the production TypeScript entry and provides the SDK at runtime. Vite+ is a development dependency only. See the [Vite+ test guide](https://viteplus.dev/guide/test).

The regression suite has **82 tests across 8 files**. All 82 passed on macOS. Ubuntu CI passed 81 and skipped one macOS-only test. Tests use temporary home directories, synthetic accounts, and mocked requests. Model subprocesses retain filesystem and network isolation. [CI workflow](https://github.com/lianxin255/paseo-plugin-zcode/actions/workflows/ci.yml)

`npm run smoke` compiles a smoke build and opens a live ACP session with the current ZCode account. Run it separately from CI.

<details>
<summary>Package a source release</summary>

Run `npm run release:pack` from the committed release revision. It uses `git archive` on `HEAD` to generate `.zip` and `.tar.gz` source archives without local `node_modules`. It also writes `CHANGELOG.md`, `release-manifest.json`, and `SHA256SUMS` to the output directory it prints. From that directory on macOS, run `shasum -a 256 -c SHA256SUMS` to verify the assets.

</details>

## Credits and License

Built on Paseo's `runAcpProvider()` and the community ACP bridge. [Paseo](https://paseo.sh) · [zcode-acp-server](https://github.com/william0wang/zcode-acp)

The plugin is licensed under [MIT](LICENSE). The bridge is distributed through npm under Apache-2.0. This is an unofficial integration with no endorsement from Zhipu AI / Z.ai. The Z.ai icon identifies the agent this plugin connects to.
