import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vite-plus/test";
import {
  accountProvider, accountSelection, bigmodel, builtinTable, custom, directLogin,
  emptyConfig, flash, large, legacy, linkedCustomer, linkedLogin, linkedLoginWithoutCustomer,
  oldConfig, personal, personalConfig, retired, savedKey, zai,
} from "./fixtures/model-catalog.mjs";

const script = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(script));
const probeScript = fileURLToPath(new URL("./fixtures/model-probe.mjs", import.meta.url));
const modelKey = (providerId, modelId) => `${providerId}\\${modelId}`;

describe("model catalog", () => {
  const bridge = realpathSync(resolve(projectRoot, "node_modules/zcode-acp-server"));
  const { version } = JSON.parse(readFileSync(join(bridge, "package.json"), "utf8"));
  console.log(`zcode-acp-server ${version}`);

  function probe({ config, credentials = {}, setting = accountSelection, providers = personalConfig, bridgeAccounts, pin }) {
    const home = mkdtempSync(join(realpathSync(tmpdir()), "paseo-model-test-"));
    try {
      const data = join(home, "v2");
      mkdirSync(data);
      const write = (name, contents) => writeFileSync(name, JSON.stringify(contents), { mode: 0o600 });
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
      assert.equal(result.status, 0, result.stderr);
      const discovery = JSON.parse(result.stdout.trim());
      const hash = createHash("sha256").update(table).digest("hex");
      assert.equal(discovery.revision, `zcode-builtin:${builtinTable.revision}:${hash}`);
      return discovery;
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }

  function assertMenuIncludes(discovery, expected) {
    assert.ok(discovery.models.includes(expected), `catalog missing ${expected}: ${JSON.stringify(discovery.models)}`);
    assert.ok(discovery.options.includes(expected), `menu missing ${expected}: ${JSON.stringify(discovery.options)}`);
  }

  function assertMenuExcludes(discovery, unexpected) {
    assert.ok(!discovery.models.includes(unexpected), `catalog includes ${unexpected}: ${JSON.stringify(discovery.models)}`);
    assert.ok(!discovery.options.includes(unexpected), `menu includes ${unexpected}: ${JSON.stringify(discovery.options)}`);
  }

  function assertEntitlement(discovery, expected) {
    assert.equal(discovery.states[accountProvider("bigmodel")]?.entitled, expected, "BigModel account snapshot entitlement");
    if (discovery.entitled) {
      assert.equal(discovery.entitled.includes(modelKey(bigmodel, flash)), expected, "BigModel Flash entitlement");
    }
  }

  test("current OAuth plan and personal provider coexist with stale config", () => {
    const discovery = probe({ config: oldConfig, credentials: directLogin });
    assertMenuIncludes(discovery, modelKey(bigmodel, flash));
    assertMenuIncludes(discovery, modelKey(personal, custom));
    assertMenuIncludes(discovery, modelKey(zai, legacy));
    assertEntitlement(discovery, true);
  });

  test("disabled personal model rules mask catalog entries", () => {
    const discovery = probe({ config: oldConfig, credentials: directLogin });
    assertMenuIncludes(discovery, modelKey(bigmodel, large));
    for (const providerId of [bigmodel, personal]) {
      assertMenuExcludes(discovery, modelKey(providerId, retired));
    }
  });

  test("ZCODE_PROVIDER pins the pending model menu", () => {
    const discovery = probe({ config: oldConfig, credentials: directLogin, pin: bigmodel });
    assertMenuIncludes(discovery, modelKey(bigmodel, flash));
    assertMenuIncludes(discovery, modelKey(bigmodel, large));
    const expected = [modelKey(bigmodel, large), modelKey(bigmodel, flash)].sort();
    assert.deepEqual(discovery.models.toSorted(), expected);
    assert.deepEqual(discovery.options.toSorted(), expected);
  });

  test("a CN login exposes the linked BigModel plan only for the current account", () => {
    const discovery = probe({ credentials: linkedLogin });
    assertMenuIncludes(discovery, modelKey(bigmodel, flash));
    assertEntitlement(discovery, true);
  });

  test("a bound linked token works for OAuth even without a customer ID", () => {
    const discovery = probe({ credentials: linkedLoginWithoutCustomer });
    assertMenuIncludes(discovery, modelKey(bigmodel, flash));
    assertEntitlement(discovery, true);
    assert.equal(discovery.usesLinkedToken, true);
  });

  test("a bound link without a customer ID cannot borrow the active profile's saved key", () => {
    const discovery = probe({
      credentials: {
        ...directLogin,
        "oauth:linked_bigmodel": linkedLoginWithoutCustomer["oauth:linked_bigmodel"],
        [savedKey("fixture-current")]: "synthetic-current-key",
      },
      setting: {},
    });
    assert.equal(discovery.usesLinkedToken, true);
    assert.equal(discovery.hasStaticAuth, false);
    assertMenuExcludes(discovery, modelKey(bigmodel, flash));
    assertEntitlement(discovery, false);
  });

  const sameFamilyLegacy = {
    provider: {
      ...oldConfig.provider,
      [bigmodel]: { enabled: true, options: { apiKey: "synthetic-old-bigmodel-key" }, models: { [legacy]: {} } },
    },
  };

  test("selected OAuth with no profile hides same-family legacy models and rejects their old keys", () => {
    const discovery = probe({
      config: sameFamilyLegacy,
      credentials: { ...directLogin, "oauth:bigmodel:user_info": "{}" },
    });
    assertEntitlement(discovery, false);
    assert.equal(discovery.hasStaticAuth, false);
    assert.equal(discovery.states[accountProvider("zai")]?.entitled, true);
    assert.equal(discovery.otherLegacyAuth, true);
    assertMenuIncludes(discovery, modelKey(zai, legacy));
    assertMenuExcludes(discovery, modelKey(bigmodel, legacy));
  });

  test("pinning an OAuth plan with no profile does not restore its legacy model", () => {
    const discovery = probe({
      config: sameFamilyLegacy,
      credentials: { ...directLogin, "oauth:bigmodel:user_info": "{}" },
      pin: bigmodel,
    });
    assertMenuExcludes(discovery, modelKey(bigmodel, legacy));
  });

  test("selected and authenticated OAuth ignores same-family legacy authorization", () => {
    const discovery = probe({ config: sameFamilyLegacy, credentials: directLogin });
    assertEntitlement(discovery, true);
    assert.equal(discovery.hasStaticAuth, false);
    assert.equal(discovery.otherLegacyAuth, true);
    assertMenuIncludes(discovery, modelKey(bigmodel, flash));
    assertMenuExcludes(discovery, modelKey(bigmodel, legacy));
  });

  test("a bridge-owned account still supplies its plan models when OAuth is selected", () => {
    const discovery = probe({
      config: sameFamilyLegacy,
      credentials: { ...directLogin, "oauth:bigmodel:user_info": "{}" },
      bridgeAccounts: { bigmodel: { apiKey: "synthetic-id.synthetic-key" } },
    });
    assertMenuIncludes(discovery, modelKey(bigmodel, flash));
    assertMenuExcludes(discovery, modelKey(bigmodel, legacy));
    assert.equal(discovery.hasStaticAuth, true);
  });

  const staleKeys = Object.fromEntries(["first", "second"].map((user) => [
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
  ]) {
    test(`${description} uses the exact saved key even when stale keys appear first`, () => {
      const discovery = probe({
        credentials: { ...staleKeys, ...credentials, [savedKey(accountIdentity)]: "synthetic-current-key" },
        setting: {},
      });
      assertMenuIncludes(discovery, modelKey(bigmodel, flash));
      assertEntitlement(discovery, true);
      assert.equal(discovery.usesExactKey, true);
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
  ]) {
    test(`${description} must not entitle BigModel Flash`, () => {
      const discovery = probe({ config, credentials });
      assertMenuExcludes(discovery, modelKey(bigmodel, flash));
      assertEntitlement(discovery, false);
      assert.equal(discovery.hasStaticAuth, false);
    });
  }
});
