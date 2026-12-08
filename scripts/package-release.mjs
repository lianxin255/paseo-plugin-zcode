import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 2 && args[0] === "--output"),
  "Usage: npm run release:pack -- [--output /absolute/output/directory]");
assert.equal(git("diff", "HEAD", "--name-only").trim(), "",
  "Commit tracked changes before packaging; archives are built from HEAD.");

const commit = git("rev-parse", "HEAD").trim();
const pkg = JSON.parse(git("show", "HEAD:package.json"));
const lock = JSON.parse(git("show", "HEAD:package-lock.json"));
assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/);
assert.equal(lock.version, pkg.version, "Lockfile version must match the package");
assert.equal(lock.packages[""].version, pkg.version, "Root lockfile version must match");
assert.equal(lock.packages["node_modules/zcode-acp-server"].version, pkg.dependencies["zcode-acp-server"]);
const files = git("ls-tree", "-r", "--name-only", "HEAD").trim().split("\n");
const releaseFiles = [
  ".gitignore", "LICENSE", "OVERVIEW.md", "README.md", "README_CN.md", "CHANGELOG.md",
  "icon.svg", "images/zcode-usage-card.png", "index.server.ts", "server/accounts.ts", "server/usage.ts",
  "package.json", "package-lock.json", "paseo-plugin.json", "tsconfig.json", "vite.config.ts",
  "scripts/package-release.mjs", "scripts/patch-zcode-acp.mjs", "scripts/smoke.mjs",
  "scripts/test-accounts.mjs", "scripts/test-acp.mjs", "scripts/test-launch.mjs",
  "scripts/test-models.mjs", "scripts/test-patch-zcode-acp.mjs", "scripts/test-usage-boundaries.mjs",
  "scripts/test-usage.mjs", "scripts/fixtures/model-guard-input.mjs", "scripts/fixtures/model-catalog.mjs",
  "scripts/fixtures/model-probe.mjs", "scripts/fixtures/launch-probe.mjs",
];
for (const file of releaseFiles) {
  assert(files.includes(file), `Release is missing ${file}`);
}
assert(!files.some((file) => /(^|\/)(?:node_modules|dist-plugin|\.deja|\.git|\.env)(?:\/|$|\.)/.test(file)),
  "Release tree contains local dependencies, generated output, or private workspace files");

const output = args[1] ? path.resolve(args[1]) : fs.mkdtempSync(path.join(os.tmpdir(), "paseo-zcode-release-"));
fs.mkdirSync(output, { recursive: true });
const stem = `${pkg.name}-${pkg.version}`;
const artifacts = [];
for (const [format, extension] of [["zip", "zip"], ["tar.gz", "tar.gz"]]) {
  const filename = `${stem}.${extension}`;
  git("archive", `--format=${format}`, `--prefix=${stem}/`, `--output=${path.join(output, filename)}`, commit, "--", ...releaseFiles);
  artifacts.push(filename);
}
fs.writeFileSync(path.join(output, "CHANGELOG.md"), git("show", "HEAD:CHANGELOG.md"));
artifacts.push("CHANGELOG.md");
fs.writeFileSync(path.join(output, "release-manifest.json"), JSON.stringify({
  name: pkg.name, version: pkg.version, commit,
  requirements: JSON.parse(git("show", "HEAD:paseo-plugin.json")).requirements,
  node: pkg.engines.node, bridge: pkg.dependencies["zcode-acp-server"],
  contents: "Plugin source, manifest, lockfile, documentation and regression tests; dependencies are installed by Paseo.",
  files: artifacts,
}, null, 2) + "\n");
artifacts.push("release-manifest.json");
const sums = artifacts.map((file) => `${createHash("sha256").update(fs.readFileSync(path.join(output, file))).digest("hex")}  ${file}`);
fs.writeFileSync(path.join(output, "SHA256SUMS"), sums.join("\n") + "\n");
console.log(JSON.stringify({ version: pkg.version, commit, output, files: [...artifacts, "SHA256SUMS"] }, null, 2));
