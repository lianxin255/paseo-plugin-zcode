<p align="center">
  <img src="icon.svg" alt="ZCode 图标" width="72" height="72">
</p>
<h1 align="center">ZCode for Paseo</h1>
<p align="center">在 Paseo 中运行 ZCode agent，查看 GLM Coding Plan 用量。</p>

<p align="center">
  <a href="https://github.com/lianxin255/paseo-plugin-zcode/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/lianxin255/paseo-plugin-zcode/actions/workflows/ci.yml/badge.svg?branch=main" alt="main 分支 CI"></a>
  <a href="https://github.com/lianxin255/paseo-plugin-zcode/releases/latest"><img src="https://img.shields.io/github/v/release/lianxin255/paseo-plugin-zcode" alt="GitHub 最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/lianxin255/paseo-plugin-zcode" alt="MIT 许可证"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>中文</strong> ·
  <a href="OVERVIEW.md">概览</a> · <a href="CHANGELOG.md">更新日志</a> ·
  <a href="https://github.com/lianxin255/paseo-plugin-zcode/releases">发布版本</a>
</p>

> **正式版 `v0.4.1`** 要求 daemon 主机运行 **Paseo ≥ 0.16.0** 和 **Node.js ≥ 22.19.0**，推荐使用 Paseo `0.20.2`。

## 功能

- **ZCode provider。** 在 Paseo 中使用 Z.ai 的 GLM 编码 agent。流式输出、Plan / Build / Edit / Guarded / Yolo 模式、权限确认、续话、模型与思考强度列表均通过标准 Agent Client Protocol（ACP）提供。
- **GLM Coding Plan 用量。** 在「用量」界面和 `paseo usage` 查看当前账号的配额窗口和重置时间。支持官方个人 Coding Plan OAuth 账号、受支持的 API Key 配置和旧版 ZCode 配置。
- **沿用已有登录。** ZCode 负责认证、工具、模型和会话存储。Paseo 无需另配 API Key。

托管安装和更新会跳过 npm 生命周期脚本，并为 `zcode-acp-server@0.109.0` 应用账号与模型保护补丁。启动器要求桥的版本和补丁哈希匹配。配额请求只发往官方端点。[工作原理与数据流向](OVERVIEW.md#how-it-works-and-where-data-goes)

## 快速开始

在 daemon 主机上安装并登录 ZCode（桌面 App 或 CLI），并确保 npm 可以访问 registry。在 `~/.paseo/config.json` 根级设置 `"pluginsEnabled": true`，然后运行 `paseo reload`。注册表中的 `supermomonga/zcode-provider` 也注册了 `zcode` ID，两者请选择其一安装。

首次安装 `v0.4.1` 时指定 Git tag：

```bash
paseo plugin install git:lianxin255/paseo-plugin-zcode --ref v0.4.1
paseo plugin ls                   # 期望：paseo-plugin-zcode  running
paseo provider diagnostic zcode   # 期望：Status Ready，并列出模型
```

安装后试用 provider：

```bash
paseo run --provider zcode "修复失败的测试"
```

![Paseo 中的 ZCode 用量卡](images/zcode-usage-card.png)

通过 Paseo 插件注册表安装时，运行 `paseo plugin add lianxin255/zcode`。注册表提供的版本可能早于 `v0.4.1`。[Paseo 插件注册表](https://paseo.sh/plugins)

<details>
<summary>从源码包或本地 checkout 安装</summary>

下载 [ZIP](https://github.com/lianxin255/paseo-plugin-zcode/releases/download/v0.4.1/paseo-plugin-zcode-0.4.1.zip) 或 [TAR.GZ](https://github.com/lianxin255/paseo-plugin-zcode/releases/download/v0.4.1/paseo-plugin-zcode-0.4.1.tar.gz)。两种包都包含源码和锁文件，安装运行依赖仍需访问 npm registry。

在 daemon 主机上将文件解压到 `~/.paseo/plugins/paseo-plugin-zcode/local-v0.4.1/checkout`，使 `paseo-plugin.json` 直接位于 `checkout` 下。启动器会在该目录的 `node_modules` 中查找桥。也可以将同一个 tag 克隆到这个目录：

```bash
git clone --branch v0.4.1 --single-branch https://github.com/lianxin255/paseo-plugin-zcode.git "$HOME/.paseo/plugins/paseo-plugin-zcode/local-v0.4.1/checkout"
```

在含有 `paseo-plugin.json` 的目录里显式应用桥补丁，再将目录安装到 Paseo：

```bash
npm ci --omit=dev --ignore-scripts
node scripts/patch-zcode-acp.mjs
paseo plugin install "$PWD"
paseo provider diagnostic zcode
```

</details>

## 升级

先把 daemon 升级到 Paseo `0.16.0` 或更高版本，再按现有安装来源升级。同一个插件 ID 再次运行 `plugin install` 会失败。

- **Git 来源。** 在 Paseo `0.20.2` 上运行 `paseo plugin update paseo-plugin-zcode --ref v0.4.1`。
- **注册表来源。** 运行 `paseo plugin update paseo-plugin-zcode` 查看注册表提供的版本。
- **本地目录。** 备份已配置的目录，在原路径替换为 `v0.4.1` 源码。在上文的 `checkout` 结构下运行两条桥准备命令。如果已配置的路径不符合该结构，就按该结构另备一份源码，让启动器找到带补丁的桥。运行 `paseo plugin reload paseo-plugin-zcode` 应用更新。

升级会保留 ZCode 登录与已有会话。保留上一版源码或目录备份，便于回滚。

## 配置与故障排查

插件会检测 macOS 上的 `/Applications/ZCode.app`、Windows 上的 `%LOCALAPPDATA%\Programs\ZCode`，以及 `PATH` 上解析到 `.cjs` 或 `.js` 文件的 `zcode` 入口。自定义安装位置时，在 `~/.paseo/config.json` 中设置 `agents.providers.zcode.env.ZCODE_BIN`：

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

daemon 也会应用桥启动的 `command` 覆盖（`replace` 或 `append`）。修改后运行 `paseo reload`。运行 `paseo provider diagnostic zcode` 可查看实际选中的桥版本、Node 二进制，以及 `ZCODE_BIN` 覆盖是否生效。

<details>
<summary>故障排查</summary>

| 现象 | 原因与处理 |
| --- | --- |
| `paseo plugin ls` 报错 | 运行 `paseo plugin logs paseo-plugin-zcode`。检查 daemon 主机的 Paseo、Node 版本及 npm registry 访问情况。 |
| `Failed to create agent: Internal error` | 查看 `~/.zcode/cli/log/zcode-acp-<date>.log`。若出现 `无法定位 CLI ZCode Built-in Provider Config`，将 `agents.providers.zcode.env.ZCODE_BIN` 指向实际的 `zcode.cjs`。 |
| 找不到带补丁的桥 | 检查当前版本的两条桥准备命令是否成功。未经修补的全局桥无法通过校验。 |
| Node 版本过旧 | 在 daemon 主机安装 Node.js ≥ 22.19.0 并检查选中的二进制。插件会探测 `node:sqlite` 和 `node:worker_threads`。 |
| 用量卡缺失或不可用 | 检查当前官方 Coding Plan 账号及已有项目密钥。如果 macOS 提示访问 ZCode 钥匙串，仅在信任此安装时授权 Paseo。配额请求会排除自定义端点。 |
| 首次会话较慢 | ZCode 启动时会扫描技能和插件。ACP 握手超时为 180 秒。 |

</details>

**平台验证。** 最近一次真实账号验证在 macOS 上进行，使用 `v0.4.0-beta.1`、Paseo `0.20.2` 和 ZCode `4.8.9`，覆盖用量卡、账号有权限时显示的 Flash 模型以及已有会话的回放。正式版 `v0.4.0` 使用相同的运行代码。`v0.4.1` 的新结构已用 Paseo 的编译器和 bundle evaluator 配合模拟账号验证。新结构以及 Linux、Windows 的真实账号端到端验证仍待进行。Linux 和 Windows 上的启动器无需 shell。已知限制和上游依赖审计结果见[发布说明](https://github.com/lianxin255/paseo-plugin-zcode/releases/tag/v0.4.1)。

## 开发

从 `v0.4.1` 起，运行代码集中在 `server/`，并提供 TypeScript 回归测试和统一的 CI 命令。[更新日志](CHANGELOG.md#041-2026-12-08)

开发工具链使用 Vite+ `1.9.0`（Vitest `5.1.2`、Vite `8.4`）和 Node.js `^22.19.0 || ^24.11.0 || >=26.0.0`。在源码目录执行：

```bash
npm ci --ignore-scripts
node scripts/patch-zcode-acp.mjs
```

| 命令 | 用途 |
| --- | --- |
| `npm run check` / `npm run ci` | 运行 lint、严格类型检查和 Vitest。GitHub Actions 运行 `npm run ci`。 |
| `npm run lint` / `npm run typecheck` | 单独运行 lint 或类型检查。 |
| `npm test` | 运行一次 Vitest 回归测试。 |
| `npm run test:list` | 列出 Vitest 实际发现的测试。 |
| `npm run test:watch` | 监听变更并重跑受影响的测试。 |

```text
index.server.ts        Paseo 固定入口，转出 server/plugin.ts
server/
  plugin.ts            注册 provider 和 usage source
  provider/            Node/桥发现、启动器与模型目录缓存
  accounts/            凭据读取、账号选择与账号请求
  usage/               额度解析与 usage source
  **/*.test.ts         与模块相邻的单元及注册测试
test/                  ACP、桥补丁、模型目录和启动集成测试
  fixtures/            隔离子进程使用的测试数据与探针
scripts/               桥补丁、源码打包、真实账号 smoke 工具
vite.config.ts         Vite+ 与 Vitest 的统一配置
```

Vitest 通过 `vite.config.ts` 发现 `server/**/*.test.ts` 和 `test/**/*.test.ts`，测试 API 来自 `vite-plus/test`。推荐在 VS Code 使用 `vitest.explorer` 扩展，Testing 面板会使用同一配置。Paseo 负责打包生产环境的 TypeScript 入口并在运行时提供 SDK。Vite+ 仅用于开发。详见 [Vite+ 测试指南](https://viteplus.dev/guide/test)。

回归套件有 **8 个文件、82 项测试**。macOS 上 82 项均通过，Ubuntu CI 通过 81 项并跳过 1 项仅适用于 macOS 的测试。测试使用临时主目录、模拟账号和模拟请求，模型子进程保留文件系统与网络隔离。[CI 工作流](https://github.com/lianxin255/paseo-plugin-zcode/actions/workflows/ci.yml)

`npm run smoke` 编译冒烟版本，并用当前 ZCode 账号打开真实 ACP 会话。此命令在 CI 之外单独运行。

<details>
<summary>打包发布源码</summary>

在已提交的发布版本上运行 `npm run release:pack`。它通过 `git archive` 从 `HEAD` 生成 `.zip` 和 `.tar.gz` 源码包，排除本地 `node_modules`，并将 `CHANGELOG.md`、`release-manifest.json` 和 `SHA256SUMS` 写入命令打印的输出目录。在 macOS 上进入该目录，运行 `shasum -a 256 -c SHA256SUMS` 校验发布资产。

</details>

## 致谢与许可证

本插件基于 Paseo 的 `runAcpProvider()` 和社区 ACP 桥。[Paseo](https://paseo.sh) · [zcode-acp-server](https://github.com/william0wang/zcode-acp)

本插件采用 [MIT](LICENSE) 许可证。ACP 桥采用 Apache-2.0 许可证，由 npm 分发。本插件是非官方集成，与智谱 AI / Z.ai 无隶属或背书关系。Z.ai 图标用于标识插件接入的 agent。
