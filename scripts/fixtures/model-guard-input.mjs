import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function readPristineGuardModules() {
  const lock = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8"));
  const { integrity, version } = lock.packages["node_modules/zcode-acp-server"];
  assert.equal(version, "0.109.0");
  const [algorithm, encoded] = integrity.split("-");
  assert.equal(algorithm, "sha512");
  const hex = Buffer.from(encoded, "base64").toString("hex");
  const cache = process.env.npm_config_cache || join(homedir(), ".npm");
  const archive = process.env.PASEO_GUARD_PRISTINE_TARBALL ||
    join(cache, "_cacache/content-v2", algorithm, hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
  let bytes;
  try {
    bytes = readFileSync(archive);
  } catch (error) {
    throw new Error("Provide the cached zcode-acp-server tarball via PASEO_GUARD_PRISTINE_TARBALL", { cause: error });
  }
  assert.equal(createHash(algorithm).update(bytes).digest("base64"), encoded);
  return Object.fromEntries(["project-token.js", "account-provider.js", "options.js"].map((fileName) => [
    fileName, execFileSync("tar", ["-xOf", "-", `package/dist/config/${fileName}`], { input: bytes, encoding: "utf8", timeout: 5_000 }),
  ]));
}
