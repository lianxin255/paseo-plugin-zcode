import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { MIN_NODE_MAJOR, MIN_NODE_VERSION } from "./constants.js";
import type { GlobalInstall } from "./types.js";

interface ScanSpec {
  versions: string;
  binSub: string;
  libSub: string;
  exe: string;
}

function versionMajor(version: string): number {
  const match = /^v?(\d+)/.exec(version);
  return match ? Number(match[1]) : 0;
}

function compareVersions(left: string, right: string): number {
  const leftParts = left.replace(/^v/, "").split(".").map(Number);
  const rightParts = right.replace(/^v/, "").split(".").map(Number);
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

export function supportsNodeVersion(version: string): boolean {
  return compareVersions(version, MIN_NODE_VERSION) >= 0;
}

function posixScans(home: string): ScanSpec[] {
  return [
    {
      versions: path.join(home, "Library", "Application Support", "fnm", "node-versions"),
      binSub: path.join("installation", "bin"),
      libSub: path.join("installation", "lib", "node_modules"),
      exe: "node",
    },
    {
      versions: path.join(home, ".nvm", "versions", "node"),
      binSub: "bin",
      libSub: path.join("lib", "node_modules"),
      exe: "node",
    },
    {
      versions: path.join(home, ".local", "share", "mise", "installs", "node"),
      binSub: "bin",
      libSub: path.join("lib", "node_modules"),
      exe: "node",
    },
  ];
}

function winScans(home: string, appdata: string): ScanSpec[] {
  return [
    {
      versions: path.join(appdata, "fnm", "node-versions"),
      binSub: "installation",
      libSub: path.join("installation", "node_modules"),
      exe: "node.exe",
    },
    {
      versions: path.join(appdata, "nvm"),
      binSub: "",
      libSub: "node_modules",
      exe: "node.exe",
    },
    {
      versions: path.join(home, "scoop", "apps"),
      binSub: "current",
      libSub: path.join("current", "node_modules"),
      exe: "node.exe",
    },
  ];
}

export function globalInstalls(): GlobalInstall[] {
  const home = os.homedir();
  const appdata = process.env.APPDATA ?? path.join(home, "AppData", "Roaming");
  const programFiles = process.env["ProgramFiles"] ?? "C:\\Program Files";
  const volta = path.join(appdata, "Volta");
  const results: GlobalInstall[] = [];
  const scans = process.platform === "win32" ? winScans(home, appdata) : posixScans(home);
  for (const spec of scans) {
    let dirs: string[];
    try {
      dirs = fs.readdirSync(spec.versions).sort((left, right) => compareVersions(right, left));
    } catch {
      continue;
    }
    for (const version of dirs) {
      const nodeBin = path.join(spec.versions, version, spec.binSub, spec.exe);
      if (!fs.existsSync(nodeBin)) continue;
      results.push({
        nodeBin,
        globalRoot: path.join(spec.versions, version, spec.libSub),
        major: versionMajor(version),
      });
    }
  }
  // Single-location installs have no version directory to inspect.
  const fixed =
    process.platform === "win32"
      ? [
          { nodeBin: path.join(volta, "bin", "node.exe"), globalRoot: path.join(volta, "lib", "node_modules") },
          { nodeBin: path.join(programFiles, "nodejs", "node.exe"), globalRoot: path.join(programFiles, "nodejs", "node_modules") },
          { nodeBin: path.join(home, "AppData", "Local", "Volta", "bin", "node.exe"), globalRoot: path.join(home, "AppData", "Local", "Volta", "lib", "node_modules") },
        ]
      : [
          { nodeBin: "/usr/local/bin/node", globalRoot: "/usr/local/lib/node_modules" },
          { nodeBin: "/opt/homebrew/bin/node", globalRoot: "/opt/homebrew/lib/node_modules" },
          { nodeBin: "/usr/bin/node", globalRoot: "/usr/lib/node_modules" },
          { nodeBin: "/home/linuxbrew/.linuxbrew/bin/node", globalRoot: "/home/linuxbrew/.linuxbrew/lib/node_modules" },
        ];
  for (const entry of fixed) {
    if (fs.existsSync(entry.nodeBin)) {
      results.push({ ...entry, major: versionMajor(nodeVersionShort(entry.nodeBin) ?? "") });
    }
  }
  return results;
}

const versionCache = new Map<string, string | null>();
function nodeVersionShort(nodeBin: string): string | null {
  const hit = versionCache.get(nodeBin);
  if (hit !== undefined) return hit;
  let version: string | null;
  try {
    version = execFileSync(nodeBin, ["--version"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    version = null;
  }
  versionCache.set(nodeBin, version);
  return version;
}

const sqliteCache = new Map<string, boolean>();
// Check actual modules as well as the version to reject Electron binaries.
function sqliteCapable(nodeBin: string): boolean {
  const hit = sqliteCache.get(nodeBin);
  if (hit !== undefined) return hit;
  let capable = false;
  try {
    const version = nodeVersionShort(nodeBin);
    if (version && supportsNodeVersion(version)) {
      execFileSync(nodeBin, ["-e", "require('node:sqlite'); require('node:worker_threads')"], {
        timeout: 6000,
        stdio: ["ignore", "ignore", "ignore"],
      });
      capable = true;
    }
  } catch {
    capable = false;
  }
  sqliteCache.set(nodeBin, capable);
  return capable;
}

function capableNodeCandidates(): string[] {
  const candidates: string[] = [];
  for (const install of globalInstalls()) {
    if (install.major >= MIN_NODE_MAJOR || install.major === 0) candidates.push(install.nodeBin);
  }
  // Probe the ambient node on PATH after the known installs.
  const executable = process.platform === "win32" ? "node.exe" : "node";
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, executable);
    if (fs.existsSync(candidate)) {
      candidates.push(candidate);
      break;
    }
  }
  return [...new Set(candidates)];
}

export function nodeForCli(cli: string): string {
  const paired = globalInstalls().find((install) => cli.startsWith(install.globalRoot + path.sep));
  if (paired && sqliteCapable(paired.nodeBin)) return paired.nodeBin;
  for (const candidate of capableNodeCandidates()) {
    if (sqliteCapable(candidate)) return candidate;
  }
  return process.execPath;
}

export function nodeVersion(nodeBin: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(nodeBin, ["--version"], { timeout: 5000 }, (error, stdout) => {
      resolve(error ? undefined : stdout.trim());
    });
  });
}
