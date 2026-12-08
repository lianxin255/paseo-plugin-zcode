export const flash = "GLM-5.3-Flash";
export const large = "GLM-5.3";
export const retired = "GLM-fixture-disabled";
export const custom = "Personal-fixture";
export const legacy = "Legacy-fixture";
export const bigmodel = "builtin:bigmodel-coding-plan";
export const zai = "builtin:zai-coding-plan";
export const personal = "personal-fixture-provider";
const accountBigmodel = "account:bigmodel-individual-coding-plan";
export const linkedCustomer = "fixture:linked/customer";

export function accountProvider(family) {
  return `account:${family}-individual-coding-plan`;
}

export const builtinTable = {
  revision: 42,
  config: {
    providerConfigRules: {
      providerRules: ["bigmodel", "zai"].map((family) => ({
        providerId: accountProvider(family),
        providerName: family,
        config: {
          access: { type: "zhipu-account", accountType: family, mode: "individual-coding-plan" },
          builtinModelIds: [large, flash, retired],
        },
      })),
    },
  },
};

export const accountSelection = {
  providerFamilyConnectionSelections: {
    bigmodel: { kind: "individual-coding-plan" },
  },
};

export const directLogin = {
  "oauth:active_provider": "bigmodel",
  "oauth:bigmodel:user_info": JSON.stringify({ id: "fixture-current" }),
  "oauth:bigmodel:access_token": "synthetic-direct-oauth",
};

export const linkedLogin = {
  "oauth:active_provider": "zai_cn",
  "oauth:zai_cn:user_info": JSON.stringify({ user_id: "fixture-current" }),
  "oauth:linked_bigmodel": JSON.stringify({ userId: "fixture-current", customerId: linkedCustomer, accessToken: "synthetic-linked-oauth" }),
};

const linkedWithoutCustomer = JSON.parse(linkedLogin["oauth:linked_bigmodel"]);
delete linkedWithoutCustomer.customerId;
export const linkedLoginWithoutCustomer = {
  ...linkedLogin,
  "oauth:linked_bigmodel": JSON.stringify(linkedWithoutCustomer),
};

export function savedKey(accountIdentity) {
  return `account-provider:coding-plan:${accountBigmodel}:account:${encodeURIComponent(accountIdentity)}:api-key`;
}

export const oldConfig = {
  provider: {
    [zai]: {
      name: "Legacy plan",
      enabled: true,
      options: { apiKey: "synthetic-legacy-key" },
      models: { [legacy]: {} },
    },
  },
};

export const emptyConfig = { provider: { [zai]: { enabled: false } } };

export const personalConfig = {
  config: {
    providerConfigRules: {
      providerRules: [{
        providerId: personal,
        providerName: "Personal fixture",
        enabled: true,
        config: {
          access: { type: "api-key", apiKey: "synthetic-personal-key" },
          api: { baseUrl: "https://models.invalid" },
        },
      }],
    },
    modelConfigRules: {
      providerModelRules: [{ providerId: accountBigmodel, modelId: retired, config: { enabled: false } }],
      manualProviderModelRules: [
        { providerId: personal, modelId: custom, config: { enabled: true } },
        { providerId: personal, modelId: retired, config: { enabled: false } },
      ],
    },
  },
};
