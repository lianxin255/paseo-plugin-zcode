import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = fileURLToPath(new URL("../node_modules/zcode-acp-server", import.meta.url));
const supportedVersion = "0.109.0";
const patches = {
  "project-token.js": [
    [
      `    if (!provider)
        return null;
    const profile = parseJsonObject(store[\`oauth:\${provider}:user_info\`]);
    if (!profile)
        return null;
    if (typeof profile.id === "string")
        return profile.id;
    const zai = provider === "zai" || provider === "zai_cn";
    return zai && typeof profile.user_id === "string" ? profile.user_id : null;`,
      `    if (provider !== "zai" && provider !== "zai_cn" && provider !== "bigmodel")
        return null;
    const profile = parseJsonObject(store[\`oauth:\${provider}:user_info\`]);
    if (!profile)
        return null;
    const id = typeof profile.id === "string" ? profile.id.trim() : "";
    const userId = typeof profile.user_id === "string" ? profile.user_id.trim() : "";
    if (id && userId && id !== userId)
        return null;
    const zai = provider === "zai" || provider === "zai_cn";
    return id || (zai ? userId : "") || null;`,
    ],
    [
      `function linkedBigModelToken(store) {
    const linked = parseJsonObject(store[OAUTH_LINKED_BIGMODEL_KEY]);
    if (!linked || typeof linked.accessToken !== "string")
        return null;
    const accountId = activeAccountId(store);
    if (!accountId || linked.userId !== accountId)
        return null;
    return linked.accessToken.trim() || null;
}`,
      `function findLinkedBigModelAccount(store, accountId) {
    const linked = parseJsonObject(store[OAUTH_LINKED_BIGMODEL_KEY]);
    if (!accountId || !linked || linked.userId !== accountId || typeof linked.accessToken !== "string" || !linked.accessToken.trim())
        return null;
    return linked;
}
export function codingPlanAccountIdentity(store, family) {
    const activeId = activeAccountId(store);
    const linked = family === "bigmodel" ? findLinkedBigModelAccount(store, activeId) : null;
    if (linked)
        return typeof linked.customerId === "string" ? linked.customerId.trim() || null : null;
    return store[OAUTH_ACTIVE_PROVIDER_KEY]?.trim() === family ? activeId : null;
}`,
    ],
    [
      String.raw`    const direct = store[oauthLoginCredentialKey(family)]?.trim() || null;
    const linked = family === "bigmodel" ? linkedBigModelToken(store) : null;
    return linked ?? (direct?.replace(/^Bearer\s+/iu, "") || null);`,
      String.raw`    const activeId = activeAccountId(store);
    if (!activeId)
        return null;
    const linked = family === "bigmodel" ? findLinkedBigModelAccount(store, activeId) : null;
    if (linked)
        return linked.accessToken.trim();
    if (store[OAUTH_ACTIVE_PROVIDER_KEY]?.trim() !== family)
        return null;
    const direct = store[oauthLoginCredentialKey(family)]?.trim();
    return direct?.replace(/^Bearer\s+/iu, "") || null;`,
    ],
  ],
  "account-provider.js": [
    [
      `zcodePersonalProviderPath, ZCODE_CREDS_PATH } from "../utils.js";`,
      `zcodeCredentialsPath, zcodePersonalProviderPath, ZCODE_CREDS_PATH } from "../utils.js";`,
    ],
    [
      `import { codingPlanLoginToken, hasOAuthLogin, isCodingPlanFamily, } from "./project-token.js";`,
      `import { codingPlanAccountIdentity, codingPlanLoginToken, hasOAuthLogin, isCodingPlanFamily, } from "./project-token.js";`,
    ],
    [
      `function storeIndividualCodingPlanKey(accountProviderId) {
    const slug = accountProviderId.slice("account:".length);
    if (!slug.endsWith("-individual-coding-plan"))
        return null;
    const prefix = \`account-provider:coding-plan:account:\${slug}:account:\`;
    for (const [key, value] of Object.entries(readCredentialStoreSync())) {
        if (key.startsWith(prefix) && key.endsWith(":api-key")) {
            const apiKey = value.trim();
            return apiKey || null;
        }
    }
    return null;`,
      String.raw`function hasRawOAuthProvider() {
    try {
        const raw = JSON.parse(readFileSync(zcodeCredentialsPath(), "utf8"));
        return !raw || typeof raw !== "object" || Array.isArray(raw) || Object.hasOwn(raw, "oauth:active_provider");
    }
    catch (error) {
        return error?.code !== "ENOENT";
    }
}
function storeIndividualCodingPlanKey(accountProviderId) {
    const family = /^account:(bigmodel|zai)-individual-coding-plan$/u.exec(accountProviderId)?.[1];
    if (!family)
        return null;
    const store = readCredentialStoreSync();
    let identity = codingPlanAccountIdentity(store, family);
    if (!Object.hasOwn(store, "oauth:active_provider") && store["account-provider:" + accountProviderId + ":auth-source"] === "manual" && !hasRawOAuthProvider())
        identity = store["account-provider:" + accountProviderId + ":identity"]?.trim();
    if (!identity || !identity.isWellFormed())
        return null;
    const key = "account-provider:coding-plan:" + accountProviderId + ":account:" + encodeURIComponent(identity) + ":api-key";
    return store[key]?.trim() || null;`,
    ],
    [
      `            if (!isCodingPlanFamily(family) || !hasOAuthLogin(family))`,
      `            if (!isCodingPlanFamily(family))`,
    ],
    [
      `function oauthSelectedCodingPlanFamilies(credsDir = path.dirname(ZCODE_CREDS_PATH))`,
      `export function oauthSelectedCodingPlanFamilies(credsDir = path.dirname(ZCODE_CREDS_PATH))`,
    ],
    [
      `    let sawVerdict = false;
    // 1) Legacy config.json`,
      `    const selectedFamilies = oauthSelectedCodingPlanFamilies(credsDir);
    const selectedPlans = new Set([...selectedFamilies].map((family) => "builtin:" + family + "-coding-plan"));
    let sawVerdict = false;
    // 1) Legacy config.json`,
    ],
    [
      `            if (p?.enabled === true && p.options?.apiKey)
                out.add(pid);`,
      `            if (!selectedPlans.has(pid) && p?.enabled === true && p.options?.apiKey)
                out.add(pid);`,
    ],
    [
      `    for (const family of oauthSelectedCodingPlanFamilies(credsDir)) {
        out.add(\`builtin:\${family}-coding-plan\`);
    }`,
      `    for (const family of selectedFamilies) {
        if (hasOAuthLogin(family))
            out.add(\`builtin:\${family}-coding-plan\`);
    }`,
    ],
    [
      `            if (storeIndividualCodingPlanKey(rule.providerId)) {
                out.add(configProviderIdFor(rule.providerId));`,
      `            const legacyId = configProviderIdFor(rule.providerId);
            if (!selectedPlans.has(legacyId) && storeIndividualCodingPlanKey(rule.providerId)) {
                out.add(legacyId);`,
    ],
    [
      `            if (m)
                out.add(m[1]);`,
      `            if (m && !selectedPlans.has(m[1]))
                out.add(m[1]);`,
    ],
  ],
  "options.js": [
    [
      `import { accountProviderIdFor, configProviderIdFor, entitledCodingPlanModels, readBuiltinTable, } from "./account-provider.js";`,
      `import { accountProviderIdFor, configProviderIdFor, entitledCodingPlanModels, oauthSelectedCodingPlanFamilies, readBuiltinTable, } from "./account-provider.js";`,
    ],
    [
      `        // ZCODE_PROVIDER pins the dropdown to one provider id.
        for (const [pid, p] of Object.entries(cfg.provider ?? {})) {
            if (pinned && pid !== pinned)`,
      `        const oauthPlanIds = new Set([...oauthSelectedCodingPlanFamilies()].map((family) => "builtin:" + family + "-coding-plan"));
        // Entitlement supplies the catalog for OAuth-selected plans, including bridge accounts.
        for (const [pid, p] of Object.entries(cfg.provider ?? {})) {
            if ((pinned && pid !== pinned) || oauthPlanIds.has(configProviderIdFor(pid)))`,
    ],
  ],
};

const hashes = {
  "project-token.js": {
    original: "c8a2c005bf0321e7a9a8c76e343366a9aa4a5b83979a41df12e69bc78e5c02b3",
    patched: "56bb8558e24eed83897edf4ffb9beb48a717fc9e2bfa1902da130cc068e8c227",
  },
  "account-provider.js": {
    original: "cb7b057f32ecdaf4bbb49fc4f7bdc4f9e6f957b0d444f6f3a68fa1d669e6967c",
    patched: "1213ef1f7d75e05e059708a8a032a264662a175efd246c082a9a37d2dadb5875",
  },
  "options.js": {
    original: "d2f497fc0a9c27f179ef74fd902d65b96357cfd5aada28eb20b4e221bb8bc829",
    patched: "f09fa3c27517c169f2422389dca8ee2c083254bd7854508738b6218c6ddb2ef7",
  },
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function writeAtomic(file, contents, mode) {
  const staging = mkdtempSync(join(dirname(file), ".model-guard-"));
  try {
    const replacement = join(staging, "replacement");
    writeFileSync(replacement, contents, { mode });
    renameSync(replacement, file);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function applyGuard() {
  const { name, version } = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  if (name !== "zcode-acp-server" || version !== supportedVersion) {
    throw new Error(`Model account guard requires zcode-acp-server ${supportedVersion}; found ${name} ${version}`);
  }
  const configDir = join(packageDir, "dist/config");
  const pending = [];
  for (const [fileName, edits] of Object.entries(patches)) {
    const file = join(configDir, fileName);
    if (realpathSync(file) !== file || !lstatSync(file).isFile()) {
      throw new Error(`Refusing to patch an indirect bridge module: ${fileName}`);
    }
    const original = readFileSync(file);
    const digest = sha256(original);
    if (digest === hashes[fileName].patched) continue;
    if (digest !== hashes[fileName].original) {
      throw new Error(`Unexpected SHA-256 for ${fileName}; model account guard not applied`);
    }
    let patched = original.toString("utf8");
    for (const [before, after] of edits) {
      if (patched.split(before).length !== 2) throw new Error(`Unexpected patch target in ${fileName}`);
      patched = patched.replace(before, () => after);
    }
    if (sha256(patched) !== hashes[fileName].patched) throw new Error(`Unexpected patched SHA-256 for ${fileName}`);
    pending.push({ file, patched });
  }

  const marker = join(configDir, "paseo-model-guard.json");
  const files = Object.fromEntries(Object.entries(hashes).map(([name, digest]) => [name, digest.patched]));
  const markerContents = `${JSON.stringify({ version, files }, null, 2)}\n`;
  let markerMatches = false;
  try {
    if (!lstatSync(marker).isFile()) throw new Error("Model guard marker must be a regular file");
    markerMatches = readFileSync(marker, "utf8") === markerContents;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const { file, patched } of pending) writeAtomic(file, patched, statSync(file).mode & 0o777);
  if (!markerMatches) writeAtomic(marker, markerContents, 0o644);
  console.log(pending.length || !markerMatches
    ? "Applied zcode-acp-server model account guard"
    : "zcode-acp-server model account guard already applied");
}

applyGuard();
