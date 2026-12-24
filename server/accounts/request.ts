import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { z } from "zod";

import { activeAccount } from "./activeAccount.js";
import { readRecord, record, valueText } from "./config.js";
import { hosts, text, timeoutMs } from "./constants.js";
import type { Account } from "./types.js";

export class AccountRequestError extends Error {
  constructor(readonly code: string, readonly status?: number) {
    super(code);
  }
}

export function assertCurrent(account: Account): void {
  if (activeAccount(account.bridgeCli)?.binding !== account.binding) throw new AccountRequestError("account_changed");
}

export async function accountRequest(account: Account, url: string, init: RequestInit, stage: "quota" | "project_token"): Promise<unknown> {
  assertCurrent(account);
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    assertCurrent(account);
    throw new AccountRequestError(`${stage}_request_failed`);
  }
  assertCurrent(account);
  if (!response.ok) throw new AccountRequestError(`${stage}_http_error`, response.status);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    assertCurrent(account);
    throw new AccountRequestError(`${stage}_invalid_response`);
  }
  assertCurrent(account);
  return payload;
}

const customerSchema = z.object({ organizations: z.array(z.object({
  organizationId: text, organizationName: z.string().nullish(),
  projects: z.array(z.object({
    projectId: text, projectName: z.string().nullish(), projectType: z.union([z.string(), z.number()]).nullish(),
  })).default([]),
})) });
const tokenSchema = z.object({
  enable: z.literal(true).optional(), accessToken: text, tokenType: z.literal("Bearer"),
  expiresAt: z.number().finite().positive(), expiresIn: z.number().finite().positive(),
});
const personalKeySchema = z.object({ apiKey: text, keyType: z.union([z.literal(0), z.literal(1)]).nullish() });

function defaultEntry<T>(entries: T[], name: (entry: T) => string | null | undefined, expected: string): T | undefined {
  const exact = entries.filter((entry) => name(entry) === expected);
  const matches = exact.length > 0 ? exact : entries.filter((entry) => name(entry)?.startsWith(expected));
  return matches.length === 1 ? matches[0] : undefined;
}

function keyListUrl(origin: string, org: string, project: string): string {
  const encodeId = (id: string) => {
    if (id === "." || id === "..") throw new AccountRequestError("project_token_invalid_response");
    return encodeURIComponent(id);
  };
  return `${origin}/api/biz/v1/organization/${encodeId(org)}/projects/${encodeId(project)}/api_keys`;
}

function zcodeClientVersion(zcodeBin?: string): string {
  const bin = valueText(process.env.ZCODE_BIN) ?? zcodeBin;
  if (!bin) return "0.0.0";
  const versionPattern = /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/;
  try {
    const realBin = fs.realpathSync(bin);
    const dir = path.dirname(realBin);
    const resources = path.dirname(dir);
    const contents = path.dirname(resources);
    if (process.platform === "darwin" && path.basename(realBin) === "zcode.cjs" &&
        path.basename(dir) === "glm" && path.basename(resources) === "Resources" &&
        path.basename(contents) === "Contents" && path.extname(path.dirname(contents)) === ".app") {
      const result = spawnSync("/usr/bin/plutil", [
        "-extract", "CFBundleShortVersionString", "raw", "-expect", "string", "-o", "-", path.join(contents, "Info.plist"),
      ], { encoding: "utf8", timeout: 1000, maxBuffer: 4096, stdio: ["ignore", "pipe", "ignore"] });
      const version = result.status === 0 ? valueText(result.stdout) : undefined;
      if (version && versionPattern.test(version)) return version;
    }
    for (const folder of [dir, resources]) {
      const version = valueText(readRecord(path.join(folder, "package.json"))?.version);
      if (version && versionPattern.test(version)) return version;
    }
  } catch {
    return "0.0.0";
  }
  return "0.0.0";
}

export async function quotaAuthorization(account: Account, zcodeBin?: string): Promise<string> {
  if (account.kind !== "oauth") return account.kind === "legacy" ? `Bearer ${account.apiKey}` : account.apiKey;

  const { origin } = hosts[account.family];
  const bearer = `Bearer ${account.loginToken}`;
  const request = async (url: string, authorization: string, body?: string) => {
    const raw = await accountRequest(account, url, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: authorization, "Content-Type": "application/json" },
      body,
    }, "project_token");
    assertCurrent(account);
    const envelope = record(raw);
    if (![0, 200, "0", "200"].includes(envelope?.code as number | string)) throw new AccountRequestError("project_token_invalid_response");
    return envelope?.data;
  };
  let location = account.location;
  if (!location) {
    const raw = await request(`${origin}/api/biz/customer/getCustomerInfo`, account.loginToken);
    assertCurrent(account);
    const customer = customerSchema.safeParse(raw);
    if (!customer.success) throw new AccountRequestError("project_token_invalid_response");
    const organization = defaultEntry(customer.data.organizations, (org) => org.organizationName, "默认机构");
    if (!organization) throw new AccountRequestError("project_location_unavailable");
    const { organizationId, projects } = organization;
    const project = defaultEntry(
      projects.filter((entry) => String(entry.projectType ?? "").trim() !== "2"),
      (entry) => entry.projectName,
      "默认项目",
    );
    if (!project) throw new AccountRequestError("project_location_unavailable");
    const { projectId } = project;
    const keys = await request(keyListUrl(origin, organizationId, projectId), account.family === "zai" ? bearer : account.loginToken);
    assertCurrent(account);
    if (!Array.isArray(keys)) throw new AccountRequestError("project_token_invalid_response");
    const named = keys.map(record).filter((entry) => entry?.name === "zcode-api-key");
    const key = personalKeySchema.safeParse(named.length === 1 ? named[0] : undefined);
    if (!key.success) throw new AccountRequestError("project_location_unavailable");
    location = { organizationId, projectId, apiKeyId: key.data.apiKey };
  }
  if (location.apiKeyId === "." || location.apiKeyId === "..") throw new AccountRequestError("project_token_invalid_response");
  const issueUrl = `${keyListUrl(origin, location.organizationId, location.projectId)}/${encodeURIComponent(location.apiKeyId)}/access_tokens`;
  const body = JSON.stringify({ clientType: "zcode", clientVersion: zcodeClientVersion(zcodeBin) });
  const started = Date.now();
  const raw = await request(issueUrl, bearer, body);
  assertCurrent(account);
  const token = tokenSchema.safeParse(raw);
  const expiresAt = token.success ? started + token.data.expiresIn * 1000 : NaN;
  if (!token.success || /\s/.test(token.data.accessToken) || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new AccountRequestError("project_token_invalid_response");
  }
  return token.data.accessToken;
}
