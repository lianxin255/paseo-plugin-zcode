import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { ProviderCatalogOptions } from "@getpaseo/plugin/server/provider";

import type { BridgeLaunch } from "./types.js";

function builtinProviderTablePaths(bin: string | undefined, env: NodeJS.ProcessEnv): string[] {
  const name = "zcode-builtin.json";
  const relative = path.join("config", "provider", name);
  const files: string[] = [];
  const explicit = env.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE?.trim();
  if (explicit) files.push(explicit);
  if (bin && /\.(cjs|mjs|js)$/.test(bin)) {
    const dir = path.dirname(path.resolve(bin));
    files.push(path.join(dir, "provider", name), path.join(dir, "..", relative));
  }
  // 跟踪 bridge 的常见桌面安装候选，包括尚未创建的内置表。
  const resources = process.platform === "win32"
    ? [
        path.join(env.LOCALAPPDATA ?? path.join(env.USERPROFILE || os.homedir(), "AppData", "Local"), "Programs", "ZCode", "resources"),
        path.join(env.ProgramFiles ?? "C:\\Program Files", "ZCode", "resources"),
      ]
    : [
        "/Applications/ZCode.app/Contents/Resources",
        path.join(env.HOME || os.homedir(), "Applications", "ZCode.app", "Contents", "Resources"),
        "/opt/ZCode/resources", "/usr/share/zcode/resources", "/usr/lib/zcode",
      ];
  for (const dir of resources) {
    files.push(path.join(dir, "glm", "provider", name), path.join(dir, relative));
  }
  return [...new Set(files)];
}

export function catalogCacheKey(launch: BridgeLaunch | undefined, options: ProviderCatalogOptions): string {
  const env = { ...process.env, ...options.launch?.env };
  const bin = env.ZCODE_BIN ?? launch?.zcodeBin;
  const home = env.ZCODE_HOME || (env.ZCODE_DATA_BASE_DIR?.trim()
    ? path.join(env.ZCODE_DATA_BASE_DIR.trim(), ".zcode")
    : path.join(env.HOME || env.USERPROFILE || os.homedir(), ".zcode"));
  // 只读取文件元数据，账号和模型配置改变后使缓存失效，不读取凭据内容。
  const files = ["config.json", "provider_config.json", "setting.json", "credentials.json"]
    .map((file) => path.join(home, "v2", file));
  files.push(bin ?? "none");
  if (launch?.bridgeCli) files.push(launch.bridgeCli);
  files.push(...builtinProviderTablePaths(bin, env));
  const stamps = files.map((file) => {
    try {
      const { ino, size, mtimeMs, ctimeMs } = fs.statSync(file);
      return [file, ino, size, mtimeMs, ctimeMs];
    } catch {
      return [file, "missing"];
    }
  });
  const state = [options.launch?.command, options.launch?.args, env.ZCODE_PROVIDER, env.ZCODE_MODEL, stamps];
  return `zcode:${createHash("sha256").update(JSON.stringify(state)).digest("hex")}`;
}
