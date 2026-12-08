import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vite-plus/test";
import { readPristineGuardModules } from "./fixtures/model-guard-input.mjs";

const untouchedModules = readPristineGuardModules();
const markerName = "paseo-model-guard.json";

function withTempPackage({ version, modules = untouchedModules }, check) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "paseo-model-guard-"));
  try {
    const scripts = join(root, "scripts");
    const script = join(scripts, "patch-zcode-acp.mjs");
    const packageDir = join(root, "node_modules/zcode-acp-server");
    const configDir = join(packageDir, "dist/config");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(scripts);
    copyFileSync(new URL("./patch-zcode-acp.mjs", import.meta.url), script);
    writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "zcode-acp-server", version }));
    for (const [fileName, source] of Object.entries(modules)) {
      writeFileSync(join(configDir, fileName), source);
    }
    const run = () => {
      const result = spawnSync(process.execPath, [
        "--permission", `--allow-fs-read=${root}`, `--allow-fs-write=${configDir}`, script,
      ], { cwd: root, env: {}, encoding: "utf8", timeout: 5_000 });
      if (result.error) throw result.error;
      return result;
    };
    const snapshot = () => Object.fromEntries([...Object.keys(modules), markerName].map((fileName) => {
      const file = join(configDir, fileName);
      try {
        const { ino, mtimeNs } = statSync(file, { bigint: true });
        return [fileName, { source: readFileSync(file, "utf8"), ino, mtimeNs }];
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return [fileName, null];
      }
    }));
    const rewrite = (fileName, text) => writeFileSync(join(configDir, fileName), text);
    check({ run, snapshot, rewrite });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("patch applies once and the second invocation does not rewrite the files", () => {
  withTempPackage({ version: "0.109.0" }, ({ run, snapshot }) => {
    const before = snapshot();
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    const installed = snapshot();
    const files = {};
    for (const fileName of Object.keys(untouchedModules)) {
      assert.notEqual(installed[fileName].source, before[fileName].source);
      files[fileName] = createHash("sha256").update(installed[fileName].source).digest("hex");
    }
    assert.deepEqual(JSON.parse(installed[markerName].source), { version: "0.109.0", files });
    const second = run();
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /already applied/);
    assert.deepEqual(snapshot(), installed);
  });
});

test("patch rejects an unsupported version without touching the files", () => {
  withTempPackage({ version: "0.109.1" }, ({ run, snapshot }) => {
    const before = snapshot();
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /requires zcode-acp-server 0\.109\.0/);
    assert.deepEqual(snapshot(), before);
  });
});

test("patch rejects pristine files with drift outside the replacement fragments before any write", () => {
  const modules = { ...untouchedModules, "options.js": `${untouchedModules["options.js"]}\n` };
  withTempPackage({ version: "0.109.0", modules }, ({ run, snapshot }) => {
    const before = snapshot();
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unexpected SHA-256 for options\.js/);
    assert.deepEqual(snapshot(), before);
  });
});

test("a marker cannot make an altered patched module acceptable", () => {
  withTempPackage({ version: "0.109.0" }, ({ run, snapshot, rewrite }) => {
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    rewrite("options.js", `${snapshot()["options.js"].source}\n`);
    const before = snapshot();
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unexpected SHA-256 for options\.js/);
    assert.deepEqual(snapshot(), before);
  });
});
