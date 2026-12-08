import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, test } from "vite-plus/test";

const root = fileURLToPath(new URL("../", import.meta.url));
const probeScript = fileURLToPath(new URL("./fixtures/launch-probe.mjs", import.meta.url));
const dependencies = fs.realpathSync(path.join(root, "node_modules"));
const tempRoot = fs.realpathSync(os.tmpdir());
let buildDir;

beforeAll(() => {
  buildDir = fs.mkdtempSync(path.join(tempRoot, "zcode-plugin-build-"));
  fs.writeFileSync(path.join(buildDir, "package.json"), '{"type":"module"}');
  fs.symlinkSync(dependencies, path.join(buildDir, "node_modules"), "junction");
  const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  const result = spawnSync(process.execPath, [
    tsc, "index.server.ts", "--outDir", buildDir, "--rootDir", ".", "--module", "esnext", "--target", "es2022",
    "--moduleResolution", "bundler", "--skipLibCheck", "--esModuleInterop", "--noEmitOnError",
  ], { cwd: root, encoding: "utf8", timeout: 30_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

afterAll(() => {
  if (buildDir) fs.rmSync(buildDir, { recursive: true, force: true });
});

test("isolates launch discovery, guard, overrides and catalog cache in a Node process", () => {
  const home = fs.mkdtempSync(path.join(tempRoot, "zcode-plugin-launch-"));
  try {
    const zcodeBin = path.join(home, "synthetic-zcode.cjs");
    fs.writeFileSync(zcodeBin, "throw new Error('Backend must not be started by registration or status');\n");
    if (process.platform !== "win32") {
      fs.symlinkSync(process.execPath, path.join(home, "synthetic-node"));
    }
    const result = spawnSync(process.execPath, [
      "--permission", "--allow-child-process", `--allow-fs-read=${probeScript}`,
      `--allow-fs-read=${buildDir}`, `--allow-fs-read=${dependencies}`, `--allow-fs-read=${process.execPath}`,
      `--allow-fs-read=${home}`, `--allow-fs-write=${home}`,
      probeScript, path.join(buildDir, "index.server.js"),
    ], {
      cwd: home,
      env: {
        PATH: path.dirname(process.execPath),
        HOME: home,
        USERPROFILE: home,
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        ZCODE_HOME: path.join(home, ".zcode"),
        ZCODE_BIN: zcodeBin,
      },
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /launch tests: ok/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
