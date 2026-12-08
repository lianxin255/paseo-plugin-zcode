import assert from "node:assert/strict";
import type { SpawnSyncReturns } from "node:child_process";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { readPristineGuardModules } from "./fixtures/model-guard-input";

const untouchedModules = readPristineGuardModules();
const markerName = "paseo-model-guard.json";

type PackageSnapshot = Record<string, { source: string; ino: bigint; mtimeNs: bigint } | null>;

interface TempPackage {
  run: () => SpawnSyncReturns<string>;
  snapshot: () => PackageSnapshot;
  rewrite: (fileName: string, text: string) => void;
}

function withTempPackage(
  { version, modules = untouchedModules }: { version: string; modules?: typeof untouchedModules },
  check: (tempPackage: TempPackage) => void,
) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "paseo-model-guard-"));
  try {
    const scripts = join(root, "scripts");
    const script = join(scripts, "patch-zcode-acp.mjs");
    const packageDir = join(root, "node_modules/zcode-acp-server");
    const configDir = join(packageDir, "dist/config");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(scripts);
    copyFileSync(new URL("../scripts/patch-zcode-acp.mjs", import.meta.url), script);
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
    const snapshot = (): PackageSnapshot => Object.fromEntries([...Object.keys(modules), markerName].map((fileName) => {
      const file = join(configDir, fileName);
      try {
        const { ino, mtimeNs } = statSync(file, { bigint: true });
        return [fileName, { source: readFileSync(file, "utf8"), ino, mtimeNs }];
      } catch (error) {
        if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
        return [fileName, null];
      }
    }));
    const rewrite = (fileName: string, text: string) => writeFileSync(join(configDir, fileName), text);
    check({ run, snapshot, rewrite });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("ZCode ACP model guard patch", () => {
  it("patch applies once and the second invocation does not rewrite the files", () => {
    withTempPackage({ version: "0.109.0" }, ({ run, snapshot }) => {
      const before = snapshot();
      const first = run();
      expect(first.status, first.stderr).toBe(0);
      const installed = snapshot();
      const files: Record<string, string> = {};
      for (const fileName of Object.keys(untouchedModules)) {
        const original = before[fileName];
        const patched = installed[fileName];
        assert.ok(original && patched, `Expected ${fileName} before and after patching`);
        expect(patched.source).not.toBe(original.source);
        files[fileName] = createHash("sha256").update(patched.source).digest("hex");
      }
      const marker = installed[markerName];
      assert.ok(marker, `Expected ${markerName} after patching`);
      expect(JSON.parse(marker.source)).toStrictEqual({ version: "0.109.0", files });
      const second = run();
      expect(second.status, second.stderr).toBe(0);
      expect(second.stdout).toMatch(/already applied/);
      expect(snapshot()).toStrictEqual(installed);
    });
  });

  it("patch rejects an unsupported version without touching the files", () => {
    withTempPackage({ version: "0.109.1" }, ({ run, snapshot }) => {
      const before = snapshot();
      const result = run();
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/requires zcode-acp-server 0\.109\.0/);
      expect(snapshot()).toStrictEqual(before);
    });
  });

  it("patch rejects pristine files with drift outside the replacement fragments before any write", () => {
    const modules = { ...untouchedModules, "options.js": `${untouchedModules["options.js"]}\n` };
    withTempPackage({ version: "0.109.0", modules }, ({ run, snapshot }) => {
      const before = snapshot();
      const result = run();
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/Unexpected SHA-256 for options\.js/);
      expect(snapshot()).toStrictEqual(before);
    });
  });

  it("a marker cannot make an altered patched module acceptable", () => {
    withTempPackage({ version: "0.109.0" }, ({ run, snapshot, rewrite }) => {
      const first = run();
      expect(first.status, first.stderr).toBe(0);
      const options = snapshot()["options.js"];
      assert.ok(options, "Expected options.js after patching");
      rewrite("options.js", `${options.source}\n`);
      const before = snapshot();
      const result = run();
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/Unexpected SHA-256 for options\.js/);
      expect(snapshot()).toStrictEqual(before);
    });
  });
});
