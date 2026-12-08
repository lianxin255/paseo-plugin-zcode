import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import { Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const bridgeVersion = "0.109.0";
const bridgeEntry = path.join("zcode-acp-server", "dist", "cli.js");
const guardedFiles = ["project-token.js", "account-provider.js", "options.js"];

function writeBridge(nodeModules, patched) {
  const cli = path.join(nodeModules, bridgeEntry);
  const dist = path.dirname(cli);
  const config = path.join(dist, "config");
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(cli, "throw new Error('Bridge must not be started by registration or status');\n");
  fs.writeFileSync(path.join(dist, "..", "package.json"), JSON.stringify({ version: bridgeVersion }));
  const files = {};
  for (const file of guardedFiles) {
    const contents = `// ${patched ? "patched" : "unpatched"} ${file}\n`;
    fs.writeFileSync(path.join(config, file), contents);
    files[file] = createHash("sha256").update(contents).digest("hex");
  }
  if (patched) {
    fs.writeFileSync(path.join(config, "paseo-model-guard.json"), JSON.stringify({ version: bridgeVersion, files }));
  }
  return { cli, config };
}

const pluginEntry = process.argv[2];
const home = os.homedir();
assert.equal(home, process.cwd());
assert.equal(process.permission.has("child"), true);
assert.equal(process.permission.has("fs.write", pluginEntry), false);
assert.throws(() => fs.readFileSync(new URL("../launch.test.ts", import.meta.url)), { code: "ERR_ACCESS_DENIED" });

let networkAttempts = 0;
const denyNetwork = () => {
  networkAttempts++;
  throw new Error("Network disabled in launch probe");
};
globalThis.fetch = denyNetwork;
Socket.prototype.connect = denyNetwork;

{
  const checkout = (id) => path.join(home, ".paseo", "plugins", "paseo-plugin-zcode", id, "checkout", "node_modules");
  const patched = writeBridge(checkout("patched"), true);
  const unpatched = writeBridge(checkout("unpatched"), false);
  fs.utimesSync(patched.cli, 1_600_000_000, 1_600_000_000);
  fs.utimesSync(unpatched.cli, 1_700_000_000, 1_700_000_000);
  // Resolve as a daemon worker in the temporary HOME, and hide machine-wide
  // bridge installs. All other filesystem operations still use real files.
  process.argv[1] = path.join(home, "synthetic-worker.js");
  globalThis.require = createRequire(import.meta.url);
  const existsSync = fs.existsSync;
  fs.existsSync = (file) => {
    if (typeof file === "string" && (!process.permission.has("fs.read", file) ||
      (file.endsWith(bridgeEntry) && !file.startsWith(home + path.sep)))) return false;
    return existsSync(file);
  };
  const { default: contribute } = await import(pathToFileURL(pluginEntry).href);
  function register() {
    let provider;
    let usage;
    const cleanup = contribute({
      registerProvider(value) { provider = value; },
      registerUsageSource(value) { usage = value; },
    });
    return { provider, usage, cleanup };
  }
  const { provider, usage, cleanup } = register();
  assert.equal(provider.id, "zcode");
  assert.equal(usage.id, "zcode");
  const status = await provider.status({});
  assert.equal(status.available, true, status.diagnostic);
  assert.ok(status.diagnostic.includes(`zcode-acp-server ${bridgeVersion} via `), status.diagnostic);
  const launcher = provider.command[1];
  assert.ok(launcher.startsWith(path.join(os.homedir(), ".paseo/plugin-launch") + path.sep));
  assert.equal(path.basename(launcher), "zcode-acp-server");
  const source = fs.readFileSync(launcher, "utf8");
  assert.ok(source.includes(JSON.stringify(process.env.ZCODE_BIN)));
  assert.ok(source.includes(JSON.stringify(pathToFileURL(patched.cli).href)), "newer unpatched checkout must be skipped");
  assert.deepEqual(await usage.discover({ kind: "global" }), []);
  const catalogKey = (env = {}) => provider.getCatalogCacheKey({
    scope: "global", launch: { command: provider.command[0], args: provider.command.slice(1), env },
  });
  const initial = await catalogKey();
  assert.equal(await catalogKey(), initial);
  assert.notEqual(await catalogKey({ ZCODE_PROVIDER: "synthetic-provider" }), initial);
  assert.notEqual(await catalogKey({ ZCODE_HOME: path.join(os.homedir(), "other-account") }), initial);
  for (const file of ["config.json", "provider_config.json", "setting.json", "credentials.json"]) {
    const before = await catalogKey();
    fs.mkdirSync(path.join(process.env.ZCODE_HOME, "v2"), { recursive: true });
    fs.writeFileSync(path.join(process.env.ZCODE_HOME, "v2", file), "{}");
    const after = await catalogKey();
    assert.notEqual(after, before, `catalog key must change with ${file}`);
    assert.equal(await catalogKey(), after);
  }
  const table = "zcode-builtin.json";
  const resources = path.join(home, "custom-install", "Resources");
  const desktopBin = path.join(resources, "glm", "zcode.cjs");
  fs.mkdirSync(path.dirname(desktopBin), { recursive: true });
  fs.copyFileSync(process.env.ZCODE_BIN, desktopBin);
  const localAppData = path.join(home, "LocalAppData");
  const fallbackResources = process.platform === "win32"
    ? path.join(localAppData, "Programs", "ZCode", "resources")
    : path.join(home, "Applications", "ZCode.app", "Contents", "Resources");
  const explicitTable = path.join(home, "explicit", table);
  for (const [file, env] of [
    [path.join(path.dirname(process.env.ZCODE_BIN), "provider", table), {}],
    [path.join(resources, "config", "provider", table), { ZCODE_BIN: desktopBin }],
    [path.join(fallbackResources, "glm", "provider", table), { LOCALAPPDATA: localAppData }],
    [path.join(fallbackResources, "config", "provider", table), { LOCALAPPDATA: localAppData }],
    [explicitTable, { ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: explicitTable }],
  ]) {
    const before = await catalogKey(env);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{}");
    const created = await catalogKey(env);
    assert.notEqual(created, before, `catalog key must change when ${file} appears`);
    fs.writeFileSync(file, '{"revision":2}');
    const updated = await catalogKey(env);
    assert.notEqual(updated, created, `catalog key must change when ${file} is updated`);
    assert.equal(await catalogKey(env), updated);
  }
  const base = path.join(os.homedir(), "relocated");
  const relocatedEnv = { ZCODE_HOME: "", ZCODE_DATA_BASE_DIR: ` ${base} ` };
  const before = await catalogKey(relocatedEnv);
  fs.mkdirSync(path.join(base, ".zcode/v2"), { recursive: true });
  fs.writeFileSync(path.join(base, ".zcode/v2/setting.json"), "{}");
  assert.notEqual(await catalogKey(relocatedEnv), before);
  if (process.platform !== "win32") {
    const olderNode = path.join(os.homedir(), "older-node");
    fs.writeFileSync(olderNode, "#!/bin/sh\nprintf 'v22.18.0\\n'\n", { mode: 0o700 });
    const rejected = await provider.status({ launch: { command: olderNode, args: [], env: {} } });
    assert.equal(rejected.available, false);
    assert.ok(rejected.diagnostic.includes("22.19.0"));
  }
  await cleanup();

  writeBridge(path.join(home, "node_modules"), false);
  if (process.platform !== "win32") {
    const global = path.join(home, ".nvm", "versions", "node", process.version);
    writeBridge(path.join(global, "lib", "node_modules"), false);
    fs.mkdirSync(path.join(global, "bin"), { recursive: true });
    fs.renameSync(path.join(home, "synthetic-node"), path.join(global, "bin", "node"));
  }
  for (const file of guardedFiles) {
    const target = path.join(patched.config, file);
    const original = fs.readFileSync(target);
    fs.appendFileSync(target, "// changed after the marker was written\n");
    const missing = register();
    const unavailable = await missing.provider.status({});
    assert.equal(unavailable.available, false, `${file} hash mismatch must reject the bridge`);
    assert.match(unavailable.diagnostic, /reinstall.*bridge.*guard/i);
    const overridden = await missing.provider.status({ launch: { command: process.execPath, args: [], env: {} } });
    assert.equal(overridden.available, true, overridden.diagnostic);
    await missing.cleanup();
    fs.writeFileSync(target, original);
  }

  fs.renameSync(patched.cli, `${patched.cli}.disabled`);
  const workerBridge = writeBridge(path.join(home, "node_modules"), true);
  const worker = register();
  const workerStatus = await worker.provider.status({});
  assert.equal(workerStatus.available, true, workerStatus.diagnostic);
  assert.ok(fs.readFileSync(worker.provider.command[1], "utf8").includes(JSON.stringify(pathToFileURL(workerBridge.cli).href)),
    "the injected require must resolve a guarded bridge relative to the daemon worker");
  await worker.cleanup();
  assert.equal(networkAttempts, 0);
  console.log(`launch tests: ok (guarded bridge ${bridgeVersion}, discovery, override, catalog, signed-out usage)`);
}
