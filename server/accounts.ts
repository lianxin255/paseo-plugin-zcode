import { spawnSync } from "node:child_process";
import { createDecipheriv, createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { hashAccountKey } from "@getpaseo/plugin/server/usage";
import { z } from "zod";

const families = ["zai", "bigmodel"] as const;
type Family = (typeof families)[number];
const hosts = {
  zai: { origin: "https://api.z.ai", quotaHost: "https://api.z.ai" },
  bigmodel: { origin: "https://bigmodel.cn", quotaHost: "https://open.bigmodel.cn" },
};
const timeoutMs = 8000;
const text = z.string().trim().min(1);
const locationSchema = z.object({ organizationId: text, projectId: text, apiKeyId: text });
type Location = z.infer<typeof locationSchema>;

type AccountSeed = { providerId: string } & (
  | { kind: "legacy" | "manual"; apiKey: string; quotaHost?: string }
  | { kind: "oauth"; family: Family; quotaHost: string; loginToken: string; location?: Location }
);
export type Account = AccountSeed & { key: string; binding: string; bridgeCli?: string };

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function valueText(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function readRecord(file: string): Record<string, unknown> | undefined {
  try {
    const value = record(JSON.parse(fs.readFileSync(file, "utf8")));
    if (!value) throw new Error("zcode_invalid_config");
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function quotaHostOf(baseUrl: unknown): string | undefined {
  if (typeof baseUrl !== "string") return;
  try {
    const url = new URL(baseUrl);
    if (url.username || url.password) return;
    return Object.values(hosts).find(({ quotaHost }) => quotaHost === url.origin)?.quotaHost;
  } catch {
    return undefined;
  }
}

function readCredential(store: Record<string, unknown>, name: string, file: string, bridgeCli?: string): string | undefined {
  const value = valueText(Object.hasOwn(store, name) ? store[name] : undefined);
  if (!value?.startsWith("enc:")) return value;
  const match = /^enc:(v1:|v2:(?:os|env):)(.+)$/.exec(value);
  if (!match) throw new Error("credential_unreadable");
  const [, format, encoded] = match;
  const configured = process.env.ZCODE_CREDENTIAL_SECRET;
  const secretFile = process.env.ZCODE_CREDENTIAL_SECRET_FILE;
  let key: Buffer;
  if (format === "v1:") {
    const secret = configured?.trim() || `zcode-credential-fallback:${os.platform()}:${os.homedir()}:${os.userInfo().username}`;
    key = createHash("sha256").update(secret).digest();
  } else if (format === "v2:env:") {
    if (configured && secretFile) throw new Error("credential_unreadable");
    const managedFile = secretFile || path.join(path.dirname(file), "credential-secret");
    if (!configured) {
      const stat = fs.lstatSync(managedFile);
      if (!stat.isFile() || stat.size < 32 || stat.size > 4096 ||
          (!secretFile && process.platform !== "win32" && (stat.mode & 0o077) !== 0)) {
        throw new Error("credential_unreadable");
      }
    }
    key = createHash("sha256").update(configured || fs.readFileSync(managedFile)).digest();
  } else {
    const bridgeEntry = bridgeCli ?? createRequire(path.resolve(process.argv[1] || "index.server.js"))
      .resolve("zcode-acp-server/package.json");
    const bridgeRequire = createRequire(bridgeEntry);
    const { Entry } = bridgeRequire("@napi-rs/keyring");
    const account = createHash("sha256").update(path.resolve(file)).digest("hex");
    const password = new Entry("ZCode Credential Encryption", account, { linux: { store: "secret-service" } }).getPassword();
    if (typeof password !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(password)) throw new Error("credential_unreadable");
    key = Buffer.from(password, "base64url");
  }
  const fingerprint = createHash("sha256").update(key).digest("hex").slice(0, 24);
  const parts = format === "v1:" ? encoded : encoded.slice(fingerprint.length + 1);
  if (format !== "v1:" && !encoded.startsWith(`${fingerprint}:`)) throw new Error("credential_unreadable");
  const fields = parts.split(".");
  if (fields.length !== 3) throw new Error("credential_unreadable");
  const [iv, tag, ciphertext] = fields.map((field) => Buffer.from(field, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return valueText(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8"));
}

function bind(scope: unknown[], account: AccountSeed, generation?: unknown): Account {
  const key = hashAccountKey(JSON.stringify(scope));
  return { ...account, key, binding: hashAccountKey(JSON.stringify([key, account, generation])) };
}

const connectionSelectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("individual-coding-plan") }).strict(),
  z.object({ kind: z.literal("start-plan") }).strict(),
  z.object({ kind: z.literal("team-coding-plan"), productId: text, organizationId: text, projectId: text }).strict(),
]);
const familyModeSchema = z.enum(["oauth", "apiKey"]);
const familySettingsSchema = z.object({
  providerFamilyDomain: z.enum(families).optional(),
  providerFamilyConnectionSelections: z.object({ zai: connectionSelectionSchema.optional(), bigmodel: connectionSelectionSchema.optional() }).optional(),
  modelProviderFamilyModes: z.object({ zai: familyModeSchema.optional(), bigmodel: familyModeSchema.optional() }).optional(),
});
type FamilySettings = z.infer<typeof familySettingsSchema>;

function selectFamily(settings: FamilySettings, pin: string | undefined): Family | undefined {
  const { providerFamilyDomain: domain, providerFamilyConnectionSelections: selections, modelProviderFamilyModes: modes } = settings;
  const selectedFamilies = families.filter((family) =>
    modes?.[family] !== "apiKey" && selections?.[family]?.kind === "individual-coding-plan",
  );
  if (pin) return selectedFamilies.find((family) => pin === `account:${family}-individual-coding-plan` || pin === `builtin:${family}-coding-plan`);
  if (domain) return selectedFamilies.find((family) => family === domain);
  return selectedFamilies.length === 1 ? selectedFamilies[0] : undefined;
}

function oauthAccount(dir: string, pin: string | undefined, family: Family, file: string, store: Record<string, unknown>, bridgeCli?: string): Account | undefined {
  const get = (name: string) => readCredential(store, name, file, bridgeCli);
  const login = get("oauth:active_provider");
  if (login !== "zai" && login !== "zai_cn" && login !== "bigmodel") return;
  const profile = record(JSON.parse(get(`oauth:${login}:user_info`) ?? "null"));
  const profileId = valueText(profile?.id);
  const userId = valueText(profile?.user_id);
  if (profileId && userId && profileId !== userId) return;
  const id = profileId ?? (login === "bigmodel" ? undefined : userId);
  const directToken = get(`oauth:${login}:access_token`);
  if (!id || id === "unknown" || !directToken) return;

  let loginToken = directToken;
  let accountId = id;
  if (family === "bigmodel") {
    const linked = record(JSON.parse(get("oauth:linked_bigmodel") ?? "null"));
    const customerId = valueText(linked?.customerId);
    const linkedToken = valueText(linked?.accessToken);
    if (linked?.userId === id && customerId && linkedToken) {
      accountId = customerId;
      loginToken = linkedToken;
    } else if (login !== family) {
      return;
    }
  } else if (login !== family) {
    return;
  }
  loginToken = loginToken.replace(/^Bearer\s+/i, "");
  if (!loginToken || /\s/.test(loginToken)) return;
  const { origin, quotaHost } = hosts[family];
  const locationId = `project-key-location:v1:${encodeURIComponent(JSON.stringify([origin, family, accountId, null, 1, "non-team"]))}`;
  const saved = locationSchema.safeParse(JSON.parse(get(locationId) ?? "null"));
  const providerId = pin ?? `builtin:${family}-coding-plan`;
  const account = bind([dir, file, "oauth", family, login, id, accountId], {
    kind: "oauth", providerId, family, quotaHost, loginToken, location: saved.data,
  }, get("oauth:session_revision"));
  return { ...account, bridgeCli };
}

export function activeAccount(bridgeCli?: string): Account | undefined {
  try {
    const explicit = valueText(process.env.ZCODE_HOME);
    const settingsDir = path.resolve(explicit ?? path.join(os.homedir(), ".zcode"), "v2");
    const dataBaseDir = valueText(process.env.ZCODE_DATA_BASE_DIR);
    const dir = !explicit && dataBaseDir ? path.resolve(dataBaseDir, ".zcode", "v2") : settingsDir;
    const credentialFile = path.join(dir, "credentials.json");
    const providerFile = path.join(dir, "provider_config.json");
    const pin = valueText(process.env.ZCODE_PROVIDER);
    const settings = readRecord(path.join(dir, "setting.json"));
    const providerConfig = readRecord(providerFile);
    const store = readRecord(credentialFile);
    const parsedSettings = familySettingsSchema.safeParse(settings ?? {});
    if (!parsedSettings.success) return;
    const { providerFamilyDomain: domain, providerFamilyConnectionSelections: selections, modelProviderFamilyModes: modes } = parsedSettings.data;
    const family = selectFamily(parsedSettings.data, pin);
    if (family) return store && oauthAccount(dir, pin, family, credentialFile, store, bridgeCli);

    if (providerConfig || store || settings) {
      if (providerConfig?.schemaVersion !== 1) return;
      const config = record(providerConfig.config);
      const rules = record(config?.providerConfigRules)?.providerRules;
      if (!Array.isArray(rules)) return;
      const preferred = pin ?? valueText(record(config?.defaultModelSelection)?.providerId);
      const usesOAuth = (family: Family) => modes?.[family] === "oauth" ||
        (modes?.[family] !== "apiKey" && selections?.[family] !== undefined);
      if (!pin && (domain ? usesOAuth(domain) : families.some(usesOAuth))) return;
      const candidates = rules.map(record).filter((rule) => !preferred || rule?.providerId === preferred);
      const eligible = candidates.flatMap((rule) => {
        const providerId = valueText(rule?.providerId);
        const config = record(rule?.config);
        const access = record(config?.access);
        const apiKey = valueText(access?.apiKey);
        const quotaHost = quotaHostOf(record(config?.api)?.baseUrl);
        if (!providerId || rule?.enabled === false || access?.type !== "zhipu-coding-plan-api-key" || !apiKey || !quotaHost) return [];
        if (!pin && domain && quotaHost !== hosts[domain].quotaHost) return [];
        return [bind([providerFile, "manual", providerId, quotaHost, apiKey], { kind: "manual", providerId, apiKey, quotaHost })];
      });
      return eligible.length === 1 && (!preferred || candidates.length === 1) ? eligible[0] : undefined;
    }

    const configFile = path.join(dir, "config.json");
    const providers = record(readRecord(configFile)?.provider);
    let fallback: Account | undefined;
    for (const [providerId, raw] of Object.entries(providers ?? {})) {
      if (pin && providerId !== pin) continue;
      const provider = record(raw);
      const options = record(provider?.options);
      const apiKey = valueText(options?.apiKey);
      if (provider?.enabled !== true || !apiKey) continue;
      const quotaHost = quotaHostOf(options?.baseURL);
      const account = bind([configFile, "legacy", providerId, quotaHost, apiKey], { kind: "legacy", providerId, apiKey, quotaHost });
      if (quotaHost) return account;
      fallback ??= account;
    }
    return fallback;
  } catch {
    return undefined;
  }
}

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
    const defaults = customer.data.organizations.filter((org) => org.organizationName === "默认机构");
    if (defaults.length !== 1) throw new AccountRequestError("project_location_unavailable");
    const { organizationId, projects } = defaults[0];
    const candidates = projects.filter((project) =>
      project.projectName === "默认项目" && String(project.projectType ?? "").trim() !== "2",
    );
    if (candidates.length !== 1) throw new AccountRequestError("project_location_unavailable");
    const { projectId } = candidates[0];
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
