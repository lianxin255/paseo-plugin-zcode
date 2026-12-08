# paseo-plugin-zcode

[English](README.md)

[Paseo](https://paseo.sh) 的 provider 插件，把 **ZCode**（智谱 Z.ai 的编码 agent，GLM 驱动）注册为一个 agent 后端。实现方式是用 Paseo 的 `runAcpProvider()` 包装社区桥 [zcode-acp-server](https://github.com/william0wang/zcode-acp)：流式输出、编辑模式、权限确认、续话、模型与思考强度列表，全部走标准 Agent Client Protocol。ZCode 自己掌管登录、工具、模型与会话存储——你已有的账号和 GLM Coding Plan 原样沿用，Paseo 里不需要配置任何 API Key。

> **非官方集成**，与智谱 AI / Z.ai 无隶属或背书关系。

**正式版** `0.4.0` 要求 Paseo `0.16.0` 或更高版本。推荐使用 Paseo `0.20.2`。详见[更新日志](CHANGELOG.md)。

## 工作原理

```text
Paseo daemon
  └─ index.server.ts（本插件）      找到桥、找到 ZCode CLI，生成启动垫片
       └─ node <生成的垫片>         垫片负责注入 ZCODE_BIN / ZCODE_NODE
            └─ zcode-acp-server     ACP 桥（版本由本仓库锁文件钉死）
                 └─ zcode app-server 真正的 ZCode 引擎  ──▶  GLM（你的 Coding Plan）
```

Paseo 从 `index.server.ts` 加载并打包 TypeScript 服务端入口。托管安装和更新时，`paseo-plugin.json` 先运行 `npm ci --omit=dev --ignore-scripts`，再运行 `node scripts/patch-zcode-acp.mjs`。这两步安装固定版本的 `zcode-acp-server@0.109.0` 并应用账号与模型保护补丁，无需开发依赖。插件启动前会核对桥的版本及三个补丁模块的 SHA-256。未经修补的全局桥不再作为备用选项。

## 它给 Paseo 带来什么

- 一个 **`zcode` provider**：流式输出、编辑模式（Plan / Build / Edit / Guarded / Yolo）、权限确认、续话、模型与思考强度列表，全走标准 Agent Client Protocol。
- 一个 **GLM Coding Plan 用量卡**，在「用量」界面和 `paseo usage` 可见。支持官方个人 Coding Plan OAuth 账号、受支持的 API Key 配置和旧版 ZCode 配置。卡片显示当前账号返回的配额窗口及重置时间。详见[用量请求与数据流](OVERVIEW.md#how-it-works-and-where-data-goes)。

## 前置条件

| 条件 | 说明 |
| --- | --- |
| daemon 上 Paseo ≥ 0.16.0 | 推荐使用已在 macOS 实测的 `0.20.2`。 |
| daemon 主机 Node.js ≥ 22.19.0 | 插件会检查 Node 能否加载 `node:sqlite` 和 `node:worker_threads`。 |
| 已安装并登录 ZCode | 可用桌面 App 或 CLI。macOS 实测版本为 ZCode `4.8.9`。 |
| 开启插件功能 | `~/.paseo/config.json` 根级写 `"pluginsEnabled": true`，然后 `paseo reload` |
| daemon 主机可用 npm 并可访问 npm registry | 安装运行依赖时需要网络，从源码包安装也需要。 |

## 安装

首次安装 `0.4.0` 时，在 daemon 主机指定 Git tag：

```bash
paseo plugin install git:lianxin255/paseo-plugin-zcode --ref v0.4.0
paseo plugin ls                   # 期望：paseo-plugin-zcode  running
paseo provider diagnostic zcode   # 期望：Status Ready，并列出模型
```

要装注册表审核的版本，请用 `paseo plugin add lianxin255/zcode`。注册表版本可能与 `0.4.0` 不同。[Paseo 插件注册表](https://paseo.sh/plugins)

### 从源码包或本地目录安装

源码包包含源码和锁文件，安装 `node_modules` 需要联网。可从 [v0.4.0 发布页](https://github.com/lianxin255/paseo-plugin-zcode/releases/tag/v0.4.0) 下载 [ZIP](https://github.com/lianxin255/paseo-plugin-zcode/releases/download/v0.4.0/paseo-plugin-zcode-0.4.0.zip) 或 [TAR.GZ](https://github.com/lianxin255/paseo-plugin-zcode/releases/download/v0.4.0/paseo-plugin-zcode-0.4.0.tar.gz)。

首次从目录安装时，请将文件解压到 daemon 主机上的 `~/.paseo/plugins/paseo-plugin-zcode/local-v0.4.0/checkout`。让 `paseo-plugin.json` 位于 `checkout` 的第一层。启动器会在该目录的 `node_modules` 中查找桥。也可以克隆同一 tag 到该目录：

```bash
git clone --branch v0.4.0 --single-branch https://github.com/lianxin255/paseo-plugin-zcode.git "$HOME/.paseo/plugins/paseo-plugin-zcode/local-v0.4.0/checkout"
```

进入解压或克隆后含有 `paseo-plugin.json` 的目录，准备固定版本的桥并注册目录：

```bash
npm ci --omit=dev --ignore-scripts
node scripts/patch-zcode-acp.mjs
paseo plugin install "$PWD"
paseo provider diagnostic zcode
```

![Paseo 中的 ZCode 用量卡](images/zcode-usage-card.png)

之后照常派活：

```bash
paseo run --provider zcode "修复失败的测试"
```

首次会话可能因 ZCode 扫描技能和插件而耗时较长。ACP 握手超时为 180 秒。

## 升级

先把 daemon 升级到 Paseo `0.16.0` 或更高版本。若 `paseo-plugin-zcode` 已安装，用相同 ID 再运行 `plugin install` 会失败。

- **Git 来源**：在 Paseo `0.20.2` 上，运行 `paseo plugin update paseo-plugin-zcode --ref v0.4.0`，将现有 Git 安装切到 `0.4.0`。
- **注册表来源**：运行 `paseo plugin update paseo-plugin-zcode` 查看注册表提供的更新。该方式跟随注册表版本。
- **本地目录**：备份已配置的目录，把 `0.4.0` 源码替换到原路径。如果原路径符合上文的 `checkout` 结构，就在原路径执行两条依赖准备命令。否则按上文的 `checkout` 结构准备一份副本，让启动器找到带补丁的桥。最后运行 `paseo plugin reload paseo-plugin-zcode`。

这些升级方式会保留 ZCode 登录和已有会话。请保留上一版的源码版本或目录备份，便于回滚。

## 配置

ZCode 装在默认位置时无需任何配置：`/Applications/ZCode.app`（macOS）、`%LOCALAPPDATA%\Programs\ZCode`（Windows），或 `PATH` 上能解析到 `.cjs`/`.js` 文件的 `zcode` 入口。非标准布局用 `~/.paseo/config.json` 的 provider 条目：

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

daemon 同样支持对桥启动做 `command` 覆盖（replace / append 两种模式）。改完记得 `paseo reload`。

## 故障排查

| 现象 | 原因与处理 |
| --- | --- |
| `paseo plugin ls` 报错 | 运行 `paseo plugin logs paseo-plugin-zcode`。检查 daemon 版本、Node 版本和 npm registry 的网络访问。 |
| `Failed to create agent: Internal error` | ZCode backend 启动即死。先查桥日记 `~/.zcode/cli/log/zcode-acp-<date>.log`；若出现 `无法定位 CLI ZCode Built-in Provider Config`，说明插件没找到真实的 `zcode.cjs`，请设置 `agents.providers.zcode.env.ZCODE_BIN` |
| 诊断提示找不到带保护补丁的桥 | 检查当前安装是否执行成功两条依赖准备命令。未经修补的全局桥无法通过校验。 |
| 状态提示 Node 版本过旧 | 在 daemon 主机安装 Node ≥ 22.19.0，再用 `paseo provider diagnostic zcode` 检查选中的 Node。 |
| 用量卡缺失或不可用 | 确认 ZCode 登录的是所需的官方 Coding Plan 账号，并已有可用的项目密钥。如果 macOS 提示访问 ZCode 凭据钥匙串，仅在信任此安装时授权 Paseo。自定义端点不参与配额查询。 |
| 首次会话较慢 | ZCode 启动时会扫描技能和插件。 |

`paseo provider diagnostic zcode` 会显示插件实际将用于启动桥的 node 二进制与桥版本，以及 `ZCODE_BIN` 覆盖是否生效。

## 平台说明

- **macOS** 实测来自运行代码与 `0.4.0` 相同的 `0.4.0-beta.1`，使用 Paseo `0.20.2` 和 ZCode `4.8.9` 验证了用量卡、模型菜单中的账号授权 Flash 模型，以及已有会话的历史回放。
- **Linux 和 Windows** 的启动垫片不依赖 shell。这两个平台尚未完成端到端实测。若采用非标准安装位置，可将 `env.ZCODE_BIN` 指向 ZCode CLI 入口。

## 开发

开发工具链使用 Vite+ `1.9.0`（Vitest `5.1.2`、Vite `8.4`）。结合插件的 Node 最低版本和 Vite+ 的支持范围，开发环境需要 Node `^22.19.0 || ^24.11.0 || >=26.0.0`。在源码目录安装依赖时跳过 npm 生命周期脚本，再单独应用桥补丁。

```bash
npm ci --ignore-scripts
node scripts/patch-zcode-acp.mjs
```

| 命令 | 用途 |
| --- | --- |
| `npm run check` / `npm run ci` | 依次运行 lint、源码与测试的类型检查、Vitest；GitHub Actions 使用同一入口。 |
| `npm run lint` | 使用 `vp lint --deny-warnings` 检查入口、`server`、`test`、`scripts` 和 Vite 配置。 |
| `npm run typecheck` | 严格检查源码和所有 TypeScript 测试。Paseo 在运行时提供 SDK。 |
| `npm test` | 用 `vp test run` 运行一次完整 Vitest 回归测试。 |
| `npm run test:list` | 列出 Vitest 实际发现的测试。 |
| `npm run test:watch` | 用 `vp test watch` 监听变更并重跑受影响的测试。 |
| `npm run smoke` | 编译本地冒烟版本，用当前 ZCode 账号运行真实 ACP 会话。 |

Paseo 的编译器允许服务端模块位于 `server/` 和 `shared/`；本插件将运行模块集中在 `server/`。项目使用单包结构，参考 [VueUse 的功能目录和相邻测试](https://vueuse.org/contributing)以及 [antfu/starter-ts](https://github.com/antfu/starter-ts) 的源码与集成测试分离方式：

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

Vitest 从 `server/**/*.test.ts` 和 `test/**/*.test.ts` 发现测试，测试 API 从 `vite-plus/test` 导入。按照 [Vite+ 官方配置](https://viteplus.dev/guide/test)，测试配置集中在 `vite.config.ts`，无需再安装另一份 Vitest 或复制配置。仓库推荐 VS Code 的 `vitest.explorer` 扩展；安装后可通过 Testing 面板使用同一配置。

普通回归测试使用临时 HOME、模拟账号和请求；模型子进程保留文件权限与网络隔离。`smoke` 是单独的真实账号验证，不包含在 CI 中。生产环境仍由 Paseo 从 `index.server.ts` 打包，部署依赖中不包含 Vite+。

在已提交的发布版本上运行 `npm run release:pack`。它通过 `git archive` 从 `HEAD` 生成 `.zip` 和 `.tar.gz` 源码包，并在同一目录写入 `CHANGELOG.md`、`release-manifest.json` 和 `SHA256SUMS`。源码包只含已提交的内容，不含本地 `node_modules`。命令会打印输出目录。在 macOS 上可进入该目录运行 `shasum -a 256 -c SHA256SUMS` 校验发布资产。

## 许可证

本插件采用 [MIT](LICENSE)。它安装的桥（`zcode-acp-server`）随 npm 分发，遵循其自身的 Apache-2.0 许可证。图标取自 Z.ai 官方 logo，仅用于指示本插件包装的是哪个 agent。
