import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import {
  accountProvider, accountSelection, bigmodel, builtinTable, custom, directLogin,
  emptyConfig, flash, large, legacy, linkedCustomer, linkedLogin, linkedLoginWithoutCustomer,
  oldConfig, personal, personalConfig, retired, savedKey, zai,
} from "./fixtures/model-catalog.mjs";

type Config = Record<string, unknown>;
type Credentials = Record<string, string>;

interface ProbeInput {
  config?: Config;
  credentials?: Credentials;
  setting?: Config;
  providers?: Config;
  bridgeAccounts?: Record<string, { apiKey: string }>;
  pin?: string;
}

interface ModelDiscovery {
  models: string[];
  options: string[];
  entitled?: string[];
  states: Record<string, { entitled: boolean } | undefined>;
  revision: string;
  usesExactKey: boolean;
  hasStaticAuth: boolean;
  usesLinkedToken: boolean;
  otherLegacyAuth: boolean;
}

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const deniedScript = new URL("../models.test.ts", new URL("./fixtures/model-probe.mjs", import.meta.url));
const probeScript = fileURLToPath(new URL("./fixtures/model-probe.mjs", import.meta.url));
const modelKey = (providerId: string, modelId: string) => `${providerId}\\${modelId}`;

describe("model catalog", () => {
  const bridge = realpathSync(resolve(projectRoot, "node_modules/zcode-acp-server"));

  beforeAll(() => {
    expect(statSync(deniedScript).isFile()).toBe(true);
  });

  function probe({ config, credentials = {}, setting = accountSelection, providers = personalConfig, bridgeAccounts, pin }: ProbeInput): ModelDiscovery {
    const home = mkdtempSync(join(realpathSync(tmpdir()), "paseo-model-test-"));
    try {
      const data = join(home, "v2");
      mkdirSync(data);
      const write = (name: string, contents: unknown) => writeFileSync(name, JSON.stringify(contents), { mode: 0o600 });
      const table = join(home, "zcode-builtin.json");
      write(table, builtinTable);
      if (config) write(join(data, "config.json"), config);
      if (bridgeAccounts) write(join(data, "acp-accounts.json"), { version: 1, accounts: bridgeAccounts });
      write(join(data, "credentials.json"), credentials);
      write(join(data, "setting.json"), setting);
      write(join(data, "provider_config.json"), providers);

      const result = spawnSync(process.execPath, [
        "--permission", `--allow-fs-read=${dirname(probeScript)}`, `--allow-fs-read=${dirname(bridge)}`,
        `--allow-fs-read=${home}`, probeScript, bridge,
      ], {
        cwd: home,
        env: {
          HOME: home,
          USERPROFILE: home,
          ZCODE_HOME: home,
          ZCODE_BIN: join(home, "synthetic-cli.mjs"),
          ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: table,
          ...(pin ? { ZCODE_PROVIDER: pin } : {}),
        },
        encoding: "utf8",
        timeout: 5_000,
      });
      if (result.error) throw result.error;
      expect(result.status, result.stderr).toBe(0);
      const discovery = JSON.parse(result.stdout.trim()) as ModelDiscovery;
      const hash = createHash("sha256").update(table).digest("hex");
      expect(discovery.revision).toBe(`zcode-builtin:${builtinTable.revision}:${hash}`);
      return discovery;
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }

  function expectMenuIncludes(discovery: ModelDiscovery, expected: string) {
    expect(discovery.models, "discovered models").toContain(expected);
    expect(discovery.options, "model menu options").toContain(expected);
  }

  function expectMenuExcludes(discovery: ModelDiscovery, unexpected: string) {
    expect(discovery.models, "discovered models").not.toContain(unexpected);
    expect(discovery.options, "model menu options").not.toContain(unexpected);
  }

  function expectEntitlement(discovery: ModelDiscovery, expected: boolean) {
    expect(discovery.states[accountProvider("bigmodel")]?.entitled, "BigModel account snapshot entitlement").toBe(expected);
    if (discovery.entitled) {
      expect(discovery.entitled.includes(modelKey(bigmodel, flash)), "BigModel Flash entitlement").toBe(expected);
    }
  }

  it("current OAuth plan and personal provider coexist with stale config", () => {
    const discovery = probe({ config: oldConfig, credentials: directLogin });
    expectMenuIncludes(discovery, modelKey(bigmodel, flash));
    expectMenuIncludes(discovery, modelKey(personal, custom));
    expectMenuIncludes(discovery, modelKey(zai, legacy));
    expectEntitlement(discovery, true);
  });

  it("disabled personal model rules mask catalog entries", () => {
    const discovery = probe({ config: oldConfig, credentials: directLogin });
    expectMenuIncludes(discovery, modelKey(bigmodel, large));
    for (const providerId of [bigmodel, personal]) {
      expectMenuExcludes(discovery, modelKey(providerId, retired));
    }
  });

  it("ZCODE_PROVIDER pins the pending model menu", () => {
    const discovery = probe({ config: oldConfig, credentials: directLogin, pin: bigmodel });
    expectMenuIncludes(discovery, modelKey(bigmodel, flash));
    expectMenuIncludes(discovery, modelKey(bigmodel, large));
    const expected = [modelKey(bigmodel, large), modelKey(bigmodel, flash)].sort();
    expect(discovery.models.toSorted()).toEqual(expected);
    expect(discovery.options.toSorted()).toEqual(expected);
  });

  it("a CN login exposes the linked BigModel plan only for the current account", () => {
    const discovery = probe({ credentials: linkedLogin });
    expectMenuIncludes(discovery, modelKey(bigmodel, flash));
    expectEntitlement(discovery, true);
  });

  it("a bound linked token works for OAuth even without a customer ID", () => {
    const discovery = probe({ credentials: linkedLoginWithoutCustomer });
    expectMenuIncludes(discovery, modelKey(bigmodel, flash));
    expectEntitlement(discovery, true);
    expect(discovery.usesLinkedToken).toBe(true);
  });

  it("a bound link without a customer ID cannot borrow the active profile's saved key", () => {
    const discovery = probe({
      credentials: {
        ...directLogin,
        "oauth:linked_bigmodel": linkedLoginWithoutCustomer["oauth:linked_bigmodel"],
        [savedKey("fixture-current")]: "synthetic-current-key",
      },
      setting: {},
    });
    expect(discovery.usesLinkedToken).toBe(true);
    expect(discovery.hasStaticAuth).toBe(false);
    expectMenuExcludes(discovery, modelKey(bigmodel, flash));
    expectEntitlement(discovery, false);
  });

  const sameFamilyLegacy = {
    provider: {
      ...oldConfig.provider,
      [bigmodel]: { enabled: true, options: { apiKey: "synthetic-old-bigmodel-key" }, models: { [legacy]: {} } },
    },
  };

  it("selected OAuth with no profile hides same-family legacy models and rejects their old keys", () => {
    const discovery = probe({
      config: sameFamilyLegacy,
      credentials: { ...directLogin, "oauth:bigmodel:user_info": "{}" },
    });
    expectEntitlement(discovery, false);
    expect(discovery.hasStaticAuth).toBe(false);
    expect(discovery.states[accountProvider("zai")]?.entitled).toBe(true);
    expect(discovery.otherLegacyAuth).toBe(true);
    expectMenuIncludes(discovery, modelKey(zai, legacy));
    expectMenuExcludes(discovery, modelKey(bigmodel, legacy));
  });

  it("pinning an OAuth plan with no profile does not restore its legacy model", () => {
    const discovery = probe({
      config: sameFamilyLegacy,
      credentials: { ...directLogin, "oauth:bigmodel:user_info": "{}" },
      pin: bigmodel,
    });
    expectMenuExcludes(discovery, modelKey(bigmodel, legacy));
  });

  it("selected and authenticated OAuth ignores same-family legacy authorization", () => {
    const discovery = probe({ config: sameFamilyLegacy, credentials: directLogin });
    expectEntitlement(discovery, true);
    expect(discovery.hasStaticAuth).toBe(false);
    expect(discovery.otherLegacyAuth).toBe(true);
    expectMenuIncludes(discovery, modelKey(bigmodel, flash));
    expectMenuExcludes(discovery, modelKey(bigmodel, legacy));
  });

  it("a bridge-owned account still supplies its plan models when OAuth is selected", () => {
    const discovery = probe({
      config: sameFamilyLegacy,
      credentials: { ...directLogin, "oauth:bigmodel:user_info": "{}" },
      bridgeAccounts: { bigmodel: { apiKey: "synthetic-id.synthetic-key" } },
    });
    expectMenuIncludes(discovery, modelKey(bigmodel, flash));
    expectMenuExcludes(discovery, modelKey(bigmodel, legacy));
    expect(discovery.hasStaticAuth).toBe(true);
  });

  const staleKeys: Credentials = Object.fromEntries(["first", "second"].map((user) => [
    savedKey(`fixture-${user}`),
    `synthetic-key-${user}`,
  ]));
  for (const [description, accountIdentity, credentials] of [
    ["active desktop account", "fixture:current/account", {
      "oauth:active_provider": "bigmodel",
      "oauth:bigmodel:user_info": JSON.stringify({ id: "fixture:current/account" }),
    }],
    ["active linked BigModel customer", linkedCustomer, linkedLogin],
    ["explicit standalone manual account", "fixture-standalone", {
      [`account-provider:${accountProvider("bigmodel")}:identity`]: "fixture-standalone",
      [`account-provider:${accountProvider("bigmodel")}:auth-source`]: "manual",
    }],
  ] satisfies [description: string, accountIdentity: string, credentials: Credentials][]) {
    it(`${description} uses the exact saved key even when stale keys appear first`, () => {
      const discovery = probe({
        credentials: { ...staleKeys, ...credentials, [savedKey(accountIdentity)]: "synthetic-current-key" },
        setting: {},
      });
      expectMenuIncludes(discovery, modelKey(bigmodel, flash));
      expectEntitlement(discovery, true);
      expect(discovery.usesExactKey).toBe(true);
    });
  }

  for (const [description, credentials, config] of [
    ["missing active account with only a linked token", { ...linkedLogin, "oauth:active_provider": "" }, emptyConfig],
    ["linked account mismatch", { ...linkedLogin, "oauth:zai_cn:user_info": JSON.stringify({ user_id: "fixture-other" }) }, emptyConfig],
    ["ambiguous active account with direct and linked tokens", { ...linkedLogin, ...directLogin, "oauth:active_provider": "" }, emptyConfig],
    ["active provider without an account profile", { ...directLogin, "oauth:bigmodel:user_info": "{}" }, emptyConfig],
    ["active profile with conflicting IDs", {
      ...directLogin, "oauth:bigmodel:user_info": JSON.stringify({ id: "fixture-current", user_id: "fixture-other" }),
    }, emptyConfig],
    ["other active provider with a stale direct token", {
      ...directLogin, "oauth:active_provider": "zai", "oauth:zai:user_info": JSON.stringify({ user_id: "fixture-other" }),
    }, emptyConfig],
    ["only stale saved keys from other accounts", staleKeys, undefined],
    ["active account whose exact saved key is absent", {
      ...staleKeys, "oauth:active_provider": "bigmodel", "oauth:bigmodel:user_info": JSON.stringify({ id: "fixture-current" }),
    }, undefined],
    ["unknown standalone auth source", {
      ...staleKeys, [`account-provider:${accountProvider("bigmodel")}:identity`]: "fixture-first",
    }, undefined],
    ["an unreadable raw active provider with a standalone manual identity", {
      ...staleKeys, "oauth:active_provider": "enc:synthetic-unreadable",
      [`account-provider:${accountProvider("bigmodel")}:identity`]: "fixture-first",
      [`account-provider:${accountProvider("bigmodel")}:auth-source`]: "manual",
    }, undefined],
  ] satisfies [description: string, credentials: Credentials, config: Config | undefined][]) {
    it(`${description} must not entitle BigModel Flash`, () => {
      const discovery = probe({ config, credentials });
      expectMenuExcludes(discovery, modelKey(bigmodel, flash));
      expectEntitlement(discovery, false);
      expect(discovery.hasStaticAuth).toBe(false);
    });
  }
});
