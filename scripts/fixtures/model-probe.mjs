import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Socket } from "node:net";
import { homedir } from "node:os";
import { sep } from "node:path";
import { pathToFileURL } from "node:url";
import { accountProvider, linkedLogin } from "./model-catalog.mjs";

assert.equal(homedir(), process.cwd());
assert.equal(process.permission.has("fs.write", process.cwd()), false);
assert.equal(process.permission.has("child"), false);
assert.throws(() => readFileSync(new URL("../test-models.mjs", import.meta.url)), { code: "ERR_ACCESS_DENIED" });

let networkAttempts = 0;
const denyNetwork = () => {
  networkAttempts++;
  throw new Error("Network disabled in model catalog probe");
};
globalThis.fetch = denyNetwork;
Socket.prototype.connect = denyNetwork;

const modelKey = (providerId, modelId) => `${providerId}\\${modelId}`;
const bridge = new URL("dist/config/", pathToFileURL(process.argv[2] + sep));
const catalog = await import(new URL("options.js", bridge));
const account = await import(new URL("account-provider.js", bridge));
const configuredModels = catalog.loadAllModels ?? catalog.configuredModels;
const models = configuredModels().map(({ providerId, modelId }) => modelKey(providerId, modelId));
const options = await catalog.buildConfigOptions({ backendKind: "zcode" }, null);
const menu = options.find(({ id }) => id === "model");
const entitled = account.entitledCodingPlanModels?.().map(({ providerId, modelId }) => modelKey(providerId, modelId));
const snapshot = account.buildAccountProviderConfig();
const auth = account.codingPlanRequestAuthFor(accountProvider("bigmodel"));
const otherLegacyAuth = account.codingPlanRequestAuthFor(accountProvider("zai"))?.apiKey === "synthetic-legacy-key";
const projectToken = await import(new URL("project-token.js", bridge));
const { readCredentialStoreSync } = await import(new URL("../backend/credential-store.js", bridge));
const expectedLinkedToken = JSON.parse(linkedLogin["oauth:linked_bigmodel"]).accessToken;
const usesLinkedToken = projectToken.codingPlanLoginToken(readCredentialStoreSync(), "bigmodel") === expectedLinkedToken;
assert.equal(networkAttempts, 0);
console.log(JSON.stringify({
  models, options: menu?.options.map(({ value }) => value), entitled, states: snapshot?.states,
  revision: snapshot?.basedOnZCodeBuiltinRevision,
  usesExactKey: auth?.apiKey === "synthetic-current-key", hasStaticAuth: Boolean(auth), usesLinkedToken,
  otherLegacyAuth,
}));
