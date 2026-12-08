import { unavailable } from "@getpaseo/plugin/server/usage";
import type { UsageAccount, UsageSourceRegistration } from "@getpaseo/plugin/server/usage";
import { z } from "zod";

import { activeAccount } from "../accounts/activeAccount.js";
import { fetchQuota } from "./report.js";

const inputSchema = z.object({ account: z.string() }).strict();

export function zcodeUsageRegistration(bridgeCli?: string, zcodeBin?: string): UsageSourceRegistration {
  return {
    id: "zcode",
    label: "ZCode",
    icon: "icon.svg",
    input: inputSchema,
    discover: async () => {
      const account = activeAccount(bridgeCli);
      if (!account) return [];
      const entry: UsageAccount = {
        key: account.key,
        label: account.providerId,
        harness: "ZCode",
        input: { account: account.key },
      };
      return [entry];
    },
    fetch: async (input) => {
      const { account: requested } = inputSchema.parse(input);
      const account = activeAccount(bridgeCli);
      if (!account || account.key !== requested) {
        return unavailable({ kind: "no_quota", detail: "account_changed" });
      }
      return fetchQuota(account, zcodeBin);
    },
  };
}
