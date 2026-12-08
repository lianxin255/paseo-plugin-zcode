import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { UsageReport } from "@getpaseo/plugin/server/usage";
import { aroundEach, describe, expect, it, vi } from "vite-plus/test";

import { activeAccount } from "../accounts/activeAccount.js";
import { fetchQuota } from "./report.js";

describe("quota report boundaries", () => {
  let reportFor: (rows: unknown[]) => Promise<UsageReport>;

  aroundEach(async (runTest) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-quota-boundaries-"));
    try {
      vi.stubEnv("ZCODE_HOME", home);
      vi.stubEnv("ZCODE_PROVIDER", undefined);
      fs.mkdirSync(path.join(home, "v2"));
      fs.writeFileSync(path.join(home, "v2/config.json"), JSON.stringify({
        provider: { glm: { enabled: true, options: { apiKey: "synthetic-key", baseURL: "https://api.z.ai/api/anthropic" } } },
      }));
      let limits: unknown[];
      vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => Response.json({ success: true, data: { limits } })));
      const account = activeAccount();
      expect.assert(account);
      reportFor = (rows) => {
        limits = rows;
        return fetchQuota(account);
      };
      await runTest();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("null counters do not override a valid percentage", async () => {
    const report = await reportFor([{ type: "TOKENS_LIMIT", number: 5, usage: 100, currentValue: null, remaining: null, percentage: 37 }]);
    expect.assert(report.status === "available");
    expect(report.windows[0].usedPct).toBe(37);
  });
  it("null, booleans, blank strings and arrays are not zero usage", async () => {
    for (const percentage of [null, false, "", " ", []]) {
      expect((await reportFor([{ type: "TOKENS_LIMIT", number: 5, percentage }])).status).toBe("unavailable");
    }
  });
  it("a malformed row cannot hide a valid window", async () => {
    const report = await reportFor([null, false, [], "bad", { type: "TOKENS_LIMIT", number: 5, percentage: 23 }]);
    expect.assert(report.status === "available");
    expect(report.windows.length).toBe(1);
    expect(report.windows[0].usedPct).toBe(23);
  });
  it("invalid reset timestamps are omitted without discarding quota", async () => {
    for (const nextResetTime of [null, false, "", 1e25]) {
      const report = await reportFor([{ type: "TOKENS_LIMIT", number: 5, percentage: 23, nextResetTime }]);
      expect.assert(report.status === "available");
      expect(report.windows[0].resetsAt ?? null).toBe(null);
    }
  });
  const windowsFor = async (limits: unknown[]) => {
    const report = await reportFor(limits);
    expect.assert(report.status === "available");
    return report.windows.map(({ id, usedPct }) => [id, usedPct]);
  };
  const token5h = { type: "TOKENS_LIMIT", number: 5, percentage: 12 };
  const tokenWeek = { type: "TOKENS_LIMIT", number: 7, percentage: 34 };
  const credit5h = { type: "CREDIT_LIMIT", unit: 3, number: 5, percentage: 98 };
  const creditWeek = { type: "CREDIT_LIMIT", unit: 6, number: 1, percentage: 56 };

  it("single-format reports keep the canonical five-hour and weekly IDs", async () => {
    expect(await windowsFor([token5h, tokenWeek])).toStrictEqual([["token_5h", 12], ["token_week", 34]]);
    expect(await windowsFor([credit5h, creditWeek])).toStrictEqual([["token_5h", 98], ["token_week", 56]]);
  });
  it("mixed reports keep all rows and give credit windows the canonical IDs", async () => {
    expect(await windowsFor([token5h, credit5h, creditWeek, tokenWeek])).toStrictEqual([
      ["token_5h:tokens_limit", 12], ["token_5h", 98],
      ["token_week", 56], ["token_week:tokens_limit", 34],
    ]);
  });
  it("same-type duplicates use sequence numbers in both mixed and single-format reports", async () => {
    expect(await windowsFor([token5h, { ...token5h, percentage: 22 }])).toStrictEqual([
      ["token_5h", 12], ["token_5h:2", 22],
    ]);
    expect(await windowsFor([token5h, credit5h, { ...token5h, percentage: 22 }, { ...credit5h, percentage: 88 }])).toStrictEqual([
      ["token_5h:tokens_limit", 12], ["token_5h", 98],
      ["token_5h:tokens_limit:2", 22], ["token_5h:2", 88],
    ]);
  });
  it("generated suffixes cannot claim an existing window ID", async () => {
    const explicitlyNamed = { type: "token_5h:tokens_limit", percentage: 44 };
    expect(await windowsFor([token5h, credit5h, explicitlyNamed])).toStrictEqual([
      ["token_5h:tokens_limit:2", 12], ["token_5h", 98], ["token_5h:tokens_limit", 44],
    ]);
  });
});
