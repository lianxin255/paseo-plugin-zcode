# paseo-plugin-zcode

Paseo provider plugin that adds **ZCode** (Z.ai's GLM coding agent) as an agent
backend by wrapping the community `zcode-acp-server` ACP bridge. Models, modes,
permissions, resume and streaming run over the standard Agent Client Protocol.

## What you get

- A `zcode` provider in Paseo: streaming turns, editing modes (Plan / Build /
  Edit / Guarded / Yolo), permission prompts, session resume, model and
  thinking catalogs discovered live from your ZCode install.
- A GLM Coding Plan usage card in the Usage screen and `paseo usage`.
- Use your existing ZCode sign-in, tools, model access, and saved conversations.
  You do not need to configure API keys in Paseo.

## Requirements

Version `0.4.0` requires Paseo ≥ 0.16.0 and Node.js ≥ 22.19.0 on the daemon
host. We recommend Paseo `0.20.2`, used with ZCode `4.8.9` in the macOS live
checks on `0.4.0-beta.1`, which has the same runtime code. Install and sign in to ZCode, enable plugins
(`"pluginsEnabled": true` in `~/.paseo/config.json`), and make npm registry
access available on the daemon host.

> This plugin registers the provider id `zcode`. The registry's
> supermomonga/zcode-provider registers the same id; install one or the
> other, not both.

## How it works and where data goes

1. For a managed install, Paseo runs `npm ci --omit=dev --ignore-scripts`
   and then `node scripts/patch-zcode-acp.mjs`. These commands install the
   pinned `zcode-acp-server@0.109.0` bridge (Apache-2.0) and patch three
   account and model modules. Directory installs run these commands manually.
2. Paseo bundles the TypeScript server entry. The plugin checks the bridge
   version and the three patched module hashes before selecting it. It probes
   Node ≥ 22.19.0 for `node:sqlite` and `node:worker_threads`, then resolves
   the ZCode CLI and writes a launcher under `~/.paseo/plugin-launch/`. The
   launcher starts the bridge, which starts ZCode and speaks ACP to Paseo.
3. ZCode handles inference, tools, and session storage. The plugin's separate
   usage source reads the active account from ZCode's `setting.json`,
   `provider_config.json`, and `credentials.json`, with support for legacy
   `config.json` and for manual API keys.
   The daemon may need permission to read ZCode's OS keychain entry if ZCode
   uses OS-backed credential encryption.
4. Usage sends quota GET requests only to the exact official origins
   `https://open.bigmodel.cn` or `https://api.z.ai`. For a supported individual
   Coding Plan OAuth account, it can query account, organization, project, and
   key information with read-only requests to the official account service
   (`https://bigmodel.cn` or `https://api.z.ai`). It then uses a POST to issue
   a short-lived project access token (PAT) for an existing project key and
   uses that token for the quota query. It does not create projects or keys.
   Non-official endpoints are excluded, redirects are rejected, and a usage
   refresh is discarded if the active account or credentials change.

The bridge can make an anonymous workflow configuration request with its version
and platform. It also offers optional remote access as a separate mode. This
plugin starts the bridge in local ACP mode.

Unofficial integration; not affiliated with or endorsed by Zhipu AI / Z.ai.

## More

The READMEs cover Git and source archive installation, upgrades, troubleshooting,
and development commands. [English](README.md) · [中文](README_CN.md) · [Changelog](CHANGELOG.md)
