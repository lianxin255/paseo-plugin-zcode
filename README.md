# paseo-plugin-zcode

[中文说明](README_CN.md)

A [Paseo](https://paseo.sh) provider plugin that adds **ZCode** — Z.ai's coding agent, backed by GLM — as an agent backend. It wraps the community [zcode-acp-server](https://github.com/william0wang/zcode-acp) ACP bridge with Paseo's `runAcpProvider()` shim: streaming, editing modes, permissions, session resume, and the model/thinking catalogs all arrive through the standard Agent Client Protocol. ZCode itself owns authentication, tools, models and conversation storage — your existing sign-in and GLM Coding Plan are used as-is, and no API keys are configured in Paseo.

> **Unofficial integration.** Not affiliated with or endorsed by Zhipu AI / Z.ai.

**Stable release** `0.4.0` requires Paseo `0.16.0` or later. We recommend Paseo `0.20.2`. See the [changelog](CHANGELOG.md).

## How it works

```text
Paseo daemon
  └─ index.server.ts (this plugin)      finds the bridge, finds the ZCode CLI,
       └─ node <generated shim>         generates a launcher that sets ZCODE_BIN/ZCODE_NODE
            └─ zcode-acp-server         the ACP bridge (pinned in this repo's lockfile)
                 └─ zcode app-server    the real ZCode engine  ──▶  GLM (your Coding Plan)
```

Paseo loads `index.server.ts` and bundles the TypeScript server entry. For managed installs and updates, `paseo-plugin.json` runs `npm ci --omit=dev --ignore-scripts` and then `node scripts/patch-zcode-acp.mjs`. This installs the pinned `zcode-acp-server@0.109.0` and applies the account and model guard without installing development dependencies. The plugin checks the bridge version and SHA-256 hashes for three patched modules before launch. An unpatched global installation does not qualify as a fallback.

## Requirements

| Requirement | Notes |
| --- | --- |
| Paseo ≥ 0.16.0 on the daemon | Recommended and verified on macOS: `0.20.2`. |
| Node.js ≥ 22.19.0 on the daemon host | The plugin probes Node for `node:sqlite` and `node:worker_threads`. |
| ZCode installed and signed in | Use the desktop app or CLI. The macOS check used ZCode `4.8.9`. |
| Plugins enabled | `"pluginsEnabled": true` at the root of `~/.paseo/config.json`, then `paseo reload` |
| npm and registry access on the daemon host | Required to install the runtime dependencies, including when starting from a source archive. |

## What it contributes to Paseo

- A **`zcode` provider** — streaming, editing modes (Plan / Build / Edit / Guarded / Yolo), permissions, session resume, and the model + thinking catalogs, all over the standard Agent Client Protocol.
- A **GLM Coding Plan usage source** in **Usage** and `paseo usage`. It supports official individual Coding Plan OAuth accounts, supported API key configurations, and legacy ZCode configurations. The card shows the quota windows and reset times returned for the active account. See [how usage data is requested](OVERVIEW.md#how-it-works-and-where-data-goes).

## Install

For a fresh install of `0.4.0` on the daemon host, select its Git tag:

```bash
paseo plugin install git:lianxin255/paseo-plugin-zcode --ref v0.4.0
paseo plugin ls                   # expect: paseo-plugin-zcode  running
paseo provider diagnostic zcode   # expect: Status Ready, model list
```

For the version approved by the registry, use `paseo plugin add lianxin255/zcode`. That command selects the registry listing and may install a different version from `0.4.0`. [Paseo plugin registry](https://paseo.sh/plugins)

### Install from a source archive or local checkout

The archive contains source and a lockfile. Installing `node_modules` requires network access. Download the [ZIP](https://github.com/lianxin255/paseo-plugin-zcode/releases/download/v0.4.0/paseo-plugin-zcode-0.4.0.zip) or [TAR.GZ](https://github.com/lianxin255/paseo-plugin-zcode/releases/download/v0.4.0/paseo-plugin-zcode-0.4.0.tar.gz) from the [v0.4.0 release](https://github.com/lianxin255/paseo-plugin-zcode/releases/tag/v0.4.0).

For a fresh directory install, extract the files into `~/.paseo/plugins/paseo-plugin-zcode/local-v0.4.0/checkout` on the daemon host. Put `paseo-plugin.json` directly in `checkout`. This location lets the launcher find the bridge under the checkout's `node_modules`. You can also clone the tag into the same directory:

```bash
git clone --branch v0.4.0 --single-branch https://github.com/lianxin255/paseo-plugin-zcode.git "$HOME/.paseo/plugins/paseo-plugin-zcode/local-v0.4.0/checkout"
```

From the extracted or cloned directory containing `paseo-plugin.json`, prepare the pinned bridge and register the directory:

```bash
npm ci --omit=dev --ignore-scripts
node scripts/patch-zcode-acp.mjs
paseo plugin install "$PWD"
paseo provider diagnostic zcode
```

![ZCode usage card in Paseo](images/zcode-usage-card.png)

Run agents as usual:

```bash
paseo run --provider zcode "Fix the failing test"
```

The first session may take longer while ZCode discovers skills and plugins. The ACP handshake window is 180 seconds.

## Upgrading

Upgrade the daemon to Paseo `0.16.0` or later first. An existing installation already owns the `paseo-plugin-zcode` ID, so a second `plugin install` with that ID fails.

- **Git source:** On Paseo `0.20.2`, switch the installed Git source to `0.4.0` with `paseo plugin update paseo-plugin-zcode --ref v0.4.0`.
- **Registry source:** Use `paseo plugin update paseo-plugin-zcode` to review the update offered by the registry. It follows the registry version.
- **Local directory:** Back up the configured directory and replace its contents with the `0.4.0` source at the same path. If that path follows the `checkout` layout above, run the two preparation commands there. Otherwise prepare a copy in the `checkout` layout so the launcher can find the patched bridge. Run `paseo plugin reload paseo-plugin-zcode` to apply the update.

These upgrades keep ZCode's sign-in and saved conversations. For a rollback, keep the previous source revision or directory backup.

## Configuration

Nothing to configure when ZCode is at a default location: `/Applications/ZCode.app` (macOS), `%LOCALAPPDATA%\Programs\ZCode` (Windows), or a `zcode` entry on `PATH` that resolves to a `.cjs`/`.js` file. For custom layouts, use the provider entry in `~/.paseo/config.json`:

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

`command` overrides (replace/append) for the bridge launch are also applied by the daemon. Run `paseo reload` after editing.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `paseo plugin ls` shows an error | Run `paseo plugin logs paseo-plugin-zcode`. Check the daemon version, Node version, and npm registry access. |
| `Failed to create agent: Internal error` | the ZCode backend died at boot. Check the bridge diary `~/.zcode/cli/log/zcode-acp-<date>.log`; if it says `无法定位 CLI ZCode Built-in Provider Config`, the plugin could not find the real `zcode.cjs` — set `agents.providers.zcode.env.ZCODE_BIN` |
| The diagnostic cannot find a protected bridge | Check that both preparation commands ran successfully for the installed release. A stock global bridge will not pass the guard. |
| Status shows an older Node version | Install Node ≥ 22.19.0 on the daemon host and check the binary selected by `paseo provider diagnostic zcode`. |
| Usage card is missing or unavailable | Check that ZCode is signed in to the intended official Coding Plan account and that its existing project key is available. If macOS prompts for access to ZCode's credential keychain entry, authorize Paseo only if you trust this installation. Custom endpoints are excluded from quota requests. |
| First session is slow | ZCode discovers skills and plugins on startup. |

`paseo provider diagnostic zcode` always shows the exact bridge version and node binary the plugin will launch, including whether a `ZCODE_BIN` override is in effect.

## Platform notes

- **macOS:** Live checks on the `0.4.0-beta.1` build, which has the same runtime code as `0.4.0`, verified the Usage card, the entitled Flash model in the picker, and replay of an existing saved session with Paseo `0.20.2` and ZCode `4.8.9`.
- **Linux and Windows:** The launcher does not require a shell. End-to-end testing is still pending on both platforms. For a nonstandard installation, point `env.ZCODE_BIN` at the ZCode CLI entry.

## Development

The development toolchain uses Vite+ `1.9.0` (Vitest `5.1.2`, Vite `8.4`) with Node `^22.19.0 || ^24.11.0 || >=26.0.0`. The development range combines the plugin's Node minimum with Vite+'s supported Node lines. In the source checkout, install dependencies with lifecycle scripts disabled, then apply the bridge patch explicitly.

```bash
npm ci --ignore-scripts
node scripts/patch-zcode-acp.mjs
```

| Command | Purpose |
| --- | --- |
| `npm run check` / `npm run ci` | Run lint, strict source/test typechecking, and Vitest. GitHub Actions uses the same entry. |
| `npm run lint` | Check the entry, `server`, `test`, `scripts`, and Vite configuration with `vp lint --deny-warnings`. |
| `npm run typecheck` | Strictly typecheck source and TypeScript tests. Paseo supplies the SDK at runtime. |
| `npm test` | Run the complete Vitest regression suite once with `vp test run`. |
| `npm run test:list` | List tests discovered by Vitest. |
| `npm run test:watch` | Rerun affected tests with `vp test watch`. |
| `npm run smoke` | Compile a smoke build and exercise a live ACP session using the current ZCode account. |

Paseo permits server modules under `server/` and `shared/`; this plugin keeps its runtime source in `server/`. The single-package layout follows [VueUse's feature directories and colocated tests](https://vueuse.org/contributing) and [antfu/starter-ts](https://github.com/antfu/starter-ts)'s separation of source and integration tests:

```text
index.server.ts        Paseo entry; re-exports server/plugin.ts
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

Vitest discovers `server/**/*.test.ts` and `test/**/*.test.ts`, using test APIs imported from `vite-plus/test`. Following the [Vite+ configuration guide](https://viteplus.dev/guide/test), test configuration lives in `vite.config.ts`; no separate Vitest installation or duplicate configuration is needed. The repository recommends the VS Code `vitest.explorer` extension, which uses this configuration in the Testing panel.

Regression tests use temporary homes, synthetic accounts and mocked requests. Model subprocesses retain filesystem and network isolation. The separate live-account `smoke` command is excluded from CI. Paseo still bundles production code from `index.server.ts`, and production dependencies do not include Vite+.

Run `npm run release:pack` from the committed release revision. It uses `git archive` on `HEAD` to create the `.zip` and `.tar.gz` source archives, then writes `CHANGELOG.md`, `release-manifest.json`, and `SHA256SUMS` beside them. The archives contain the committed source and omit local `node_modules`. The command prints the output directory. From that directory on macOS, run `shasum -a 256 -c SHA256SUMS` to check the assets.

## License

[MIT](LICENSE) for this plugin. The bridge it installs (`zcode-acp-server`) ships under its own Apache-2.0 license from npm. The icon is Z.ai's logo mark, used nominatively to indicate which agent this plugin wraps.
