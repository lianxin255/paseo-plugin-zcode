import os from "node:os";
import path from "node:path";

import { hashAccountKey } from "@getpaseo/plugin/server/usage";

import { readRecord, record, valueText } from "./config.js";
import { families, familySettingsSchema, hosts, locationSchema } from "./constants.js";
import { readCredential } from "./credentials.js";
import type { Account, AccountSeed, Family, FamilySettings } from "./types.js";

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

function bind(scope: unknown[], account: AccountSeed, generation?: unknown): Account {
  const key = hashAccountKey(JSON.stringify(scope));
  return { ...account, key, binding: hashAccountKey(JSON.stringify([key, account, generation])) };
}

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
  const locationId = (version: "v1" | "v2") =>
    `project-key-location:${version}:${encodeURIComponent(JSON.stringify([origin, family, accountId, null, 1, "non-team"]))}`;
  const saved = locationSchema.safeParse(JSON.parse(get(locationId("v1")) ?? get(locationId("v2")) ?? "null"));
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
