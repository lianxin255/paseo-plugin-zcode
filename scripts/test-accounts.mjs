import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { onTestFinished, test, vi } from "vite-plus/test";

import { zcodeUsageRegistration } from "../server/usage.ts";

const intl = "https://api.z.ai";
const cn = "https://bigmodel.cn";
const quota = "/api/monitor/usage/quota/limit";
const customer = "/api/biz/customer/getCustomerInfo";
const keys = "/api/biz/v1/organization/org/projects/project/api_keys";
const selection = { kind: "individual-coding-plan" };
const cipherSecret = "synthetic-credential-secret";
const syntheticSession = {
  "oauth:active_provider": "zai",
  "oauth:session_revision": "revision-one",
  "oauth:zai:user_info": JSON.stringify({ user_id: "user-one" }),
  "oauth:zai:access_token": "synthetic-login",
};
const locationName = (origin, family, id) =>
  `project-key-location:v1:${encodeURIComponent(JSON.stringify([origin, family, id, null, 1, "non-team"]))}`;
const location = JSON.stringify({ organizationId: "org", projectId: "project", apiKeyId: "key-id" });
const quotaPayload = { success: true, data: { level: "Pro", limits: [{ type: "CREDIT_LIMIT", unit: 3, number: 5, percentage: 27 }] } };
const tokenPayload = (overrides) => ({
  code: "200",
  data: { accessToken: "synthetic-pat", tokenType: "Bearer", expiresIn: 60, expiresAt: Date.now() / 1000 + 60, ...overrides },
});
const project = { projectId: "project", projectName: "默认项目", projectType: 1 };
const defaultOrganization = (projects) => ({ organizationId: "org", organizationName: "默认机构", projects });
const customerPayload = (organizations) => ({ code: 0, data: { organizations } });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

function encrypt(value, osKey) {
  const iv = randomBytes(12);
  const cipherKey = osKey ?? createHash("sha256").update(cipherSecret).digest();
  const cipher = createCipheriv("aes-256-gcm", cipherKey, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const prefix = osKey ? `enc:v2:os:${createHash("sha256").update(osKey).digest("hex").slice(0, 24)}:` : "enc:v1:";
  return `${prefix}${[iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".")}`;
}

function fixture(useDataBase = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-test-accounts-"));
  const v2 = useDataBase ? path.join(root, ".zcode", "v2") : path.join(root, "v2");
  const env = ["ZCODE_HOME", "ZCODE_DATA_BASE_DIR", "ZCODE_PROVIDER", "ZCODE_CREDENTIAL_SECRET", "ZCODE_CREDENTIAL_SECRET_FILE", "ZCODE_CREDENTIALS_FILE", "ZCODE_PERSONAL_PROVIDER_CONFIG_FILE", "ZCODE_BIN"];
  const saved = Object.fromEntries(env.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  onTestFinished(() => {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.mkdirSync(v2, { recursive: true });
  for (const key of env) delete process.env[key];
  process.env[useDataBase ? "ZCODE_DATA_BASE_DIR" : "ZCODE_HOME"] = root;
  process.env.ZCODE_CREDENTIAL_SECRET = cipherSecret;
  const calls = [];
  let respond = (url) => {
    if (url.endsWith("/access_tokens")) return json(tokenPayload());
    if (url.endsWith(quota)) return json(quotaPayload);
    throw new Error("unexpected synthetic request");
  };
  globalThis.fetch = async (url, init) => {
    calls.push([url, init.method, new Headers(init.headers).get("Authorization"), init.redirect, init.signal instanceof AbortSignal]);
    return respond(url, init);
  };
  const write = (name, data) => fs.writeFileSync(path.join(v2, name), JSON.stringify(data));
  const writeSession = (values, encrypted = false) => write("credentials.json", encrypted
    ? Object.fromEntries(Object.entries(values).map(([key, value]) => [key, encrypt(value)]))
    : values);
  const writeSelection = (family = "zai", chosen = selection) => write("setting.json", {
    providerFamilyDomain: family, providerFamilyConnectionSelections: { [family]: chosen },
  });
  const writeLegacy = () => write("config.json", {
    provider: { legacy: { enabled: true, options: { apiKey: "synthetic-legacy", baseURL: intl } } },
  });
  const reg = zcodeUsageRegistration();
  const discover = () => reg.discover({ kind: "global" });
  const card = async () => {
    const accounts = await discover();
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].input.account, accounts[0].key);
    return accounts[0];
  };
  const fetchCard = async () => reg.fetch((await card()).input);
  return { root, v2, reg, write, writeSession, writeSelection, writeLegacy, calls, discover, card, fetchCard, stub(fn) { respond = fn; } };
}

test("modern OAuth without config uses the active account's saved location and raw PAT", async () => {
  const f = fixture();
  f.writeSelection();
  f.writeSession({
    ...syntheticSession,
    [locationName(intl, "zai", "other-user")]: JSON.stringify({ organizationId: "other", projectId: "other", apiKeyId: "other" }),
    [locationName(intl, "zai", "user-one")]: location,
  }, true);
  assert.equal((await f.fetchCard()).status, "available");
  assert.deepEqual(f.calls, [
    [`${intl}${keys}/key-id/access_tokens`, "POST", "Bearer synthetic-login", "error", true],
    [`${intl}${quota}`, "GET", "synthetic-pat", "error", true],
  ]);
});

test("explicit modern OAuth selection wins over legacy and binds linked BigModel", async () => {
  const f = fixture();
  f.writeLegacy();
  f.writeSelection("bigmodel");
  const linked = { userId: "user-one", customerId: "customer-one", accessToken: "synthetic-linked" };
  f.writeSession({ ...syntheticSession, "oauth:linked_bigmodel": JSON.stringify(linked), [locationName(cn, "bigmodel", "customer-one")]: location });
  const card = await f.card();
  assert.equal(card.label, "builtin:bigmodel-coding-plan");
  assert.equal((await f.reg.fetch(card.input)).status, "available");
  assert.deepEqual(f.calls.map((call) => [call[0], call[2]]), [
    [`${cn}${keys}/key-id/access_tokens`, "Bearer synthetic-linked"],
    [`https://open.bigmodel.cn${quota}`, "synthetic-pat"],
  ]);
  f.calls.length = 0;
  f.writeSession({ ...syntheticSession, "oauth:linked_bigmodel": JSON.stringify({ ...linked, userId: "previous-user" }) });
  assert.deepEqual(await f.discover(), []);
  assert.equal((await f.reg.fetch(card.input)).status, "unavailable");
  assert.deepEqual(f.calls, []);
});

test("conflicting current profile identifiers cannot query quota", async () => {
  const f = fixture();
  f.writeSelection();
  f.writeSession({ ...syntheticSession, "oauth:zai:user_info": JSON.stringify({ id: "user-one", user_id: "user-two" }) });
  assert.deepEqual(await f.discover(), []);
  assert.deepEqual(f.calls, []);
});

test("direct BigModel requires profile.id and prefers a link bound to that profile", async () => {
  const f = fixture();
  f.writeSelection("bigmodel");
  const session = {
    "oauth:active_provider": "bigmodel",
    "oauth:bigmodel:access_token": "synthetic-login",
    "oauth:linked_bigmodel": JSON.stringify({ userId: "user-one", customerId: "customer-one", accessToken: "synthetic-linked" }),
    [locationName(cn, "bigmodel", "customer-one")]: location,
  };
  f.writeSession({ ...session, "oauth:bigmodel:user_info": JSON.stringify({ user_id: "user-one" }) });
  assert.deepEqual(await f.discover(), []);
  assert.deepEqual(f.calls, []);
  f.writeSession({ ...session, "oauth:bigmodel:user_info": JSON.stringify({ id: "user-one" }) });
  assert.equal((await f.fetchCard()).status, "available");
  assert.equal(f.calls[0][2], "Bearer synthetic-linked");
});

test("official modern manual Key is supported and custom or missing pins make no request", async () => {
  const f = fixture();
  f.writeLegacy();
  const rule = (providerId, baseUrl) => ({ providerId, enabled: true, config: { access: { type: "zhipu-coding-plan-api-key", apiKey: "synthetic-manual" }, api: { baseUrl } } });
  f.write("provider_config.json", { schemaVersion: 1, config: {
    providerConfigRules: { providerRules: [rule("manual", intl), rule("custom", "https://custom.example")] },
    modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] },
  } });
  const card = await f.card();
  assert.equal(card.label, "manual");
  assert.equal((await f.reg.fetch(card.input)).status, "available");
  assert.deepEqual(f.calls, [[`${intl}${quota}`, "GET", "synthetic-manual", "error", true]]);
  f.calls.length = 0;
  for (const pin of ["custom", "missing", "legacy"]) {
    process.env.ZCODE_PROVIDER = pin;
    assert.equal((await f.reg.fetch(card.input)).status, "unavailable");
  }
  assert.deepEqual(f.calls, []);
});

test("modern missing identity and Team/Start selection never fall back to legacy", async () => {
  const f = fixture();
  f.writeLegacy();
  f.writeSelection();
  const session = { ...syntheticSession };
  delete session["oauth:zai:user_info"];
  f.writeSession(session);
  assert.deepEqual(await f.discover(), []);
  f.writeSession(syntheticSession);
  for (const kind of ["team-coding-plan", "start-plan"]) {
    f.writeSelection("zai", { kind });
    assert.deepEqual(await f.discover(), []);
  }
  assert.deepEqual(f.calls, []);
});

test("invalid or unreadable settings cannot fall back to a valid manual provider", async () => {
  const f = fixture();
  f.write("provider_config.json", { schemaVersion: 1, config: { providerConfigRules: { providerRules: [{
    providerId: "manual", config: { access: { type: "zhipu-coding-plan-api-key", apiKey: "synthetic-manual" }, api: { baseUrl: intl } },
  }] } } });
  const card = await f.card();
  const settingsFile = path.join(f.v2, "setting.json");
  for (const raw of ["{", "[]", "null"]) {
    fs.writeFileSync(settingsFile, raw);
    assert.deepEqual(await f.discover(), []);
    assert.equal((await f.reg.fetch(card.input)).status, "unavailable");
  }
  fs.unlinkSync(settingsFile);
  fs.mkdirSync(settingsFile);
  assert.deepEqual(await f.discover(), []);
  assert.equal((await f.reg.fetch(card.input)).status, "unavailable");
  assert.deepEqual(f.calls, []);
});

test("a migrated apiKey mode uses the current manual provider instead of stale OAuth", async () => {
  const f = fixture();
  f.writeSession({ ...syntheticSession, [locationName(intl, "zai", "user-one")]: location });
  f.write("setting.json", {
    providerFamilyDomain: "zai", providerFamilyConnectionSelections: { zai: selection },
    modelProviderFamilyModes: { zai: "apiKey" },
  });
  f.write("provider_config.json", { schemaVersion: 1, config: { providerConfigRules: { providerRules: [{
    providerId: "manual", config: { access: { type: "zhipu-coding-plan-api-key", apiKey: "synthetic-manual" }, api: { baseUrl: intl } },
  }] } } });
  assert.equal((await f.card()).label, "manual");
  assert.equal((await f.fetchCard()).status, "available");
  assert.deepEqual(f.calls, [[`${intl}${quota}`, "GET", "synthetic-manual", "error", true]]);
});

test("manual quota follows the current family unless a provider is explicitly pinned", async () => {
  const f = fixture();
  const bigmodel = "https://open.bigmodel.cn";
  const rule = (providerId, baseUrl) => ({ providerId, config: {
    access: { type: "zhipu-coding-plan-api-key", apiKey: `synthetic-${providerId}` }, api: { baseUrl },
  } });
  const zaiRule = rule("manual-zai", intl);
  const bigmodelRule = rule("manual-bigmodel", bigmodel);
  const writeRules = (providerRules, providerId) => f.write("provider_config.json", { schemaVersion: 1, config: {
    providerConfigRules: { providerRules }, defaultModelSelection: { providerId },
  } });
  const settings = { providerFamilyDomain: "zai", modelProviderFamilyModes: { zai: "apiKey" } };
  f.write("setting.json", settings);
  writeRules([bigmodelRule]);
  assert.deepEqual(await f.discover(), []);
  assert.deepEqual(f.calls, []);

  f.write("setting.json", { ...settings, providerFamilyConnectionSelections: { bigmodel: selection } });
  writeRules([bigmodelRule, zaiRule]);
  assert.equal((await f.card()).label, "manual-zai");
  assert.equal((await f.fetchCard()).status, "available");
  process.env.ZCODE_PROVIDER = "manual-bigmodel";
  assert.equal((await f.card()).label, "manual-bigmodel");
  assert.equal((await f.fetchCard()).status, "available");
  assert.deepEqual(f.calls.map(([url, , auth]) => [url, auth]), [
    [`${intl}${quota}`, "synthetic-manual-zai"], [`${bigmodel}${quota}`, "synthetic-manual-bigmodel"],
  ]);
  delete process.env.ZCODE_PROVIDER;
  writeRules([bigmodelRule, zaiRule], "manual-bigmodel");
  assert.deepEqual(await f.discover(), []);
  writeRules([zaiRule]);
  f.write("setting.json", { ...settings, modelProviderFamilyModes: { zai: "oauth" } });
  assert.deepEqual(await f.discover(), []);
  assert.equal(f.calls.length, 2);
});

test("malformed family settings reject manual quota even with a valid pin", async () => {
  const f = fixture();
  f.write("provider_config.json", { schemaVersion: 1, config: { providerConfigRules: { providerRules: [{
    providerId: "manual", config: { access: { type: "zhipu-coding-plan-api-key", apiKey: "synthetic-manual" }, api: { baseUrl: intl } },
  }] } } });
  const card = await f.card();
  for (const malformed of [
    { providerFamilyDomain: [] },
    { modelProviderFamilyModes: [] },
    { modelProviderFamilyModes: { zai: [] } },
    { providerFamilyConnectionSelections: [] },
    { providerFamilyConnectionSelections: { zai: { kind: "invalid" } } },
  ]) {
    for (const pin of [undefined, "manual"]) {
      if (pin) process.env.ZCODE_PROVIDER = pin;
      else delete process.env.ZCODE_PROVIDER;
      f.write("setting.json", malformed);
      assert.deepEqual(await f.discover(), []);
      assert.equal((await f.reg.fetch(card.input)).status, "unavailable");
    }
  }
  assert.deepEqual(f.calls, []);
});

test("selection and credentials use the configured ZCode data root", async () => {
  const f = fixture(true);
  f.writeSelection();
  f.writeSession({ ...syntheticSession, [locationName(intl, "zai", "user-one")]: location });
  assert.equal((await f.fetchCard()).status, "available");
  assert.deepEqual(f.calls.map((call) => call[1]), ["POST", "GET"]);
});

test("managed bridge resolves and reuses its keyring during account checks", async () => {
  const f = fixture();
  const originalEntry = process.argv[1];
  process.argv[1] = path.join(f.root, "daemon", "host.js");
  onTestFinished(() => { process.argv[1] = originalEntry; });
  const managed = path.join(f.root, "managed", "zcode-acp-server");
  const bridgeCli = path.join(managed, "dist", "cli.js");
  const keyring = path.join(managed, "node_modules", "@napi-rs", "keyring");
  fs.mkdirSync(keyring, { recursive: true });
  fs.mkdirSync(path.dirname(bridgeCli), { recursive: true });
  fs.writeFileSync(bridgeCli, "");
  const osKey = randomBytes(32);
  const keyId = createHash("sha256").update(path.join(f.v2, "credentials.json")).digest("hex");
  fs.writeFileSync(path.join(keyring, "index.js"), `exports.Entry = class {
    constructor(service, account) {
      if (service !== "ZCode Credential Encryption" || account !== ${JSON.stringify(keyId)}) throw new Error("unexpected keyring scope");
    }
    getPassword() { return ${JSON.stringify(osKey.toString("base64url"))}; }
  };`);
  f.writeSelection();
  f.writeSession(Object.fromEntries(Object.entries({
    ...syntheticSession, [locationName(intl, "zai", "user-one")]: location,
  }).map(([name, value]) => [name, encrypt(value, osKey)])));
  const reg = zcodeUsageRegistration(bridgeCli);
  const cards = await reg.discover({ kind: "global" });
  assert.equal(cards.length, 1);
  assert.equal((await reg.fetch(cards[0].input)).status, "available");
  assert.deepEqual(f.calls.map((call) => call[1]), ["POST", "GET"]);
});

test("location discovery reads only the unique default personal project and existing Key", async () => {
  const f = fixture();
  f.writeSelection();
  f.writeSession({ ...syntheticSession, [locationName(intl, "zai", "previous-user")]: location });
  const org = defaultOrganization([project]);
  const existingKey = { name: "zcode-api-key", apiKey: "key-id" };
  for (const [organizations, keyList, expectedMethods] of [
    [[{ ...org, organizationName: "另一默认机构" }], [], ["GET"]],
    [[org, defaultOrganization([])], [], ["GET"]],
    [[defaultOrganization([{ ...project, projectName: "旧默认项目" }])], [], ["GET"]],
    [[defaultOrganization([{ ...project, projectType: "2" }])], [], ["GET"]],
    [[defaultOrganization([project, { ...project, projectId: "duplicate" }])], [], ["GET"]],
    [[org], [], ["GET", "GET"]],
    [[org], [existingKey, { ...existingKey, apiKey: "other" }], ["GET", "GET"]],
    ...[2, "2", 99, false].map((keyType) => [[org], [{ ...existingKey, keyType }], ["GET", "GET"]]),
    [[defaultOrganization([project, { ...project, projectId: "team", projectType: "2" }])], [existingKey], ["GET", "GET", "POST", "GET"]],
  ]) {
    f.calls.length = 0;
    f.stub((url) => {
      if (url === `${intl}${customer}`) return json(customerPayload(organizations));
      if (url === `${intl}${keys}`) return json({ code: 200, data: keyList });
      if (url === `${intl}${keys}/key-id/access_tokens`) return json(tokenPayload());
      return json(quotaPayload);
    });
    assert.equal((await f.fetchCard()).status === "available", expectedMethods.includes("POST"));
    assert.deepEqual(f.calls.map((call) => call[1]), expectedMethods);
    assert.equal(f.calls[0][2], "synthetic-login");
    if (f.calls[1]) assert.equal(f.calls[1][2], "Bearer synthetic-login");
  }
});

test("invalid, expired, rejected and failed PAT requests never reach quota or disclose details", async () => {
  const f = fixture();
  f.writeSelection();
  f.writeSession({ ...syntheticSession, [locationName(intl, "zai", "user-one")]: location });
  let now = Date.now();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  onTestFinished(() => { clock.mockRestore(); });
  for (const [respond, expected] of [
    [() => { now += 1000; return json(tokenPayload({ expiresIn: 1 })); }, { status: "error", error: "project_token_invalid_response" }],
    [() => json(tokenPayload({ expiresAt: 0 })), { status: "error", error: "project_token_invalid_response" }],
    [() => json(tokenPayload({ tokenType: "Basic" })), { status: "error", error: "project_token_invalid_response" }],
    [() => json({ diagnostic: "synthetic-pat" }, 403), { status: "unavailable", problem: { kind: "rejected", status: 403 } }],
    [() => { throw new Error("synthetic-login"); }, { status: "error", error: "project_token_request_failed" }],
  ]) {
    f.calls.length = 0;
    f.stub(respond);
    assert.deepEqual(await f.fetchCard(), expected);
    assert.equal(f.calls.length, 1);
  }
});

test("PAT uses relative lifespan and the ZCode binary's version with a safe fallback", async () => {
  const f = fixture();
  f.writeSelection();
  f.writeSession({ ...syntheticSession, [locationName(intl, "zai", "user-one")]: location });
  const bin = path.join(f.root, "zcode.cjs");
  fs.writeFileSync(bin, "");
  const requestedVersions = [];
  f.stub((url, init) => {
    if (url.endsWith("/access_tokens")) {
      requestedVersions.push(JSON.parse(init.body).clientVersion);
      return json(tokenPayload({ expiresAt: Date.now() / 1000 - 120 }));
    }
    return json(quotaPayload);
  });
  process.env.ZCODE_BIN = bin;
  assert.equal((await f.fetchCard()).status, "available");
  fs.writeFileSync(path.join(f.root, "package.json"), JSON.stringify({ name: "@zcode/cli", version: "4.2.7" }));
  assert.equal((await f.fetchCard()).status, "available");
  assert.deepEqual(requestedVersions, ["0.0.0", "4.2.7"]);
});

test("PAT reads the macOS bundle version for its packaged CLI", { skip: process.platform !== "darwin" }, async () => {
  const f = fixture();
  f.writeSelection();
  f.writeSession({ ...syntheticSession, [locationName(intl, "zai", "user-one")]: location });
  const contents = path.join(f.root, "ZCode Fixture.app", "Contents");
  const bin = path.join(contents, "Resources", "glm", "zcode.cjs");
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, "");
  fs.writeFileSync(path.join(contents, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleVersion</key><string>190</string>
<key>CFBundleShortVersionString</key><string>4.8.9</string>
</dict></plist>`);
  const reg = zcodeUsageRegistration(undefined, bin);
  const requestedVersions = [];
  f.stub((url, init) => {
    if (!url.endsWith("/access_tokens")) return json(quotaPayload);
    requestedVersions.push(JSON.parse(init.body).clientVersion);
    return json(tokenPayload());
  });
  const [card] = await reg.discover({ kind: "global" });
  assert.equal((await reg.fetch(card.input)).status, "available");
  assert.deepEqual(requestedVersions, ["4.8.9"]);
});

test("switch during PAT fetch and stale Usage card never query the new account", async () => {
  const f = fixture();
  f.writeSelection();
  f.writeSession({ ...syntheticSession, [locationName(intl, "zai", "user-one")]: location });
  const stale = await f.card();
  f.stub(() => {
    f.writeSession({ ...syntheticSession, "oauth:zai:user_info": JSON.stringify({ id: "user-two" }), "oauth:session_revision": "revision-two", [locationName(intl, "zai", "user-two")]: location });
    return json(tokenPayload());
  });
  assert.equal((await f.reg.fetch(stale.input)).status, "unavailable");
  assert.equal(f.calls.length, 1);
  assert.notEqual(stale.key, (await f.card()).key);
  assert.equal((await f.reg.fetch(stale.input)).status, "unavailable");
  assert.equal(f.calls.length, 1);
});

test("legacy authenticates as before and a missing or custom pin never falls back", async () => {
  const f = fixture();
  f.writeLegacy();
  const card = await f.card();
  assert.equal((await f.reg.fetch(card.input)).status, "available");
  assert.deepEqual(f.calls, [[`${intl}${quota}`, "GET", "Bearer synthetic-legacy", "error", true]]);
  process.env.ZCODE_PROVIDER = "missing";
  assert.equal((await f.reg.fetch(card.input)).status, "unavailable");
  assert.equal(f.calls.length, 1);
});
