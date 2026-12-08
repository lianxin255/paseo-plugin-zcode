import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { aroundEach, describe, it, vi } from "vite-plus/test";

import { zcodeUsageRegistration } from "../server/usage.ts";

describe("quota report boundaries", () => {
  let reportFor;

  aroundEach(async (runTest) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-quota-boundaries-"));
    try {
      vi.stubEnv("ZCODE_HOME", home);
      vi.stubEnv("ZCODE_PROVIDER", undefined);
      fs.mkdirSync(path.join(home, "v2"));
      fs.writeFileSync(path.join(home, "v2/config.json"), JSON.stringify({
        provider: { glm: { enabled: true, options: { apiKey: "synthetic-key", baseURL: "https://api.z.ai/api/anthropic" } } },
      }));
      let limits;
      vi.stubGlobal("fetch", async () => Response.json({ success: true, data: { limits } }));
      const registration = zcodeUsageRegistration();
      const [account] = await registration.discover({ kind: "global" });
      assert.ok(account);
      reportFor = (rows) => {
        limits = rows;
        return registration.fetch(account.input);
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
    assert.equal(report.status, "available");
    assert.equal(report.windows[0].usedPct, 37);
  });
  it("null, booleans, blank strings and arrays are not zero usage", async () => {
    for (const percentage of [null, false, "", " ", []]) {
      assert.equal((await reportFor([{ type: "TOKENS_LIMIT", number: 5, percentage }])).status, "unavailable");
    }
  });
  it("a malformed row cannot hide a valid window", async () => {
    const report = await reportFor([null, false, [], "bad", { type: "TOKENS_LIMIT", number: 5, percentage: 23 }]);
    assert.equal(report.status, "available");
    assert.equal(report.windows.length, 1);
    assert.equal(report.windows[0].usedPct, 23);
  });
  it("invalid reset timestamps are omitted without discarding quota", async () => {
    for (const nextResetTime of [null, false, "", 1e25]) {
      const report = await reportFor([{ type: "TOKENS_LIMIT", number: 5, percentage: 23, nextResetTime }]);
      assert.equal(report.status, "available");
      assert.equal(report.windows[0].resetsAt ?? null, null);
    }
  });
  const windowsFor = async (limits) => {
    const report = await reportFor(limits);
    assert.equal(report.status, "available");
    return report.windows.map(({ id, usedPct }) => [id, usedPct]);
  };
  const token5h = { type: "TOKENS_LIMIT", number: 5, percentage: 12 };
  const tokenWeek = { type: "TOKENS_LIMIT", number: 7, percentage: 34 };
  const credit5h = { type: "CREDIT_LIMIT", unit: 3, number: 5, percentage: 98 };
  const creditWeek = { type: "CREDIT_LIMIT", unit: 6, number: 1, percentage: 56 };

  it("single-format reports keep the canonical five-hour and weekly IDs", async () => {
    assert.deepEqual(await windowsFor([token5h, tokenWeek]), [["token_5h", 12], ["token_week", 34]]);
    assert.deepEqual(await windowsFor([credit5h, creditWeek]), [["token_5h", 98], ["token_week", 56]]);
  });
  it("mixed reports keep all rows and give credit windows the canonical IDs", async () => {
    assert.deepEqual(await windowsFor([token5h, credit5h, creditWeek, tokenWeek]), [
      ["token_5h:tokens_limit", 12], ["token_5h", 98],
      ["token_week", 56], ["token_week:tokens_limit", 34],
    ]);
  });
  it("same-type duplicates use sequence numbers in both mixed and single-format reports", async () => {
    assert.deepEqual(await windowsFor([token5h, { ...token5h, percentage: 22 }]), [
      ["token_5h", 12], ["token_5h:2", 22],
    ]);
    assert.deepEqual(await windowsFor([token5h, credit5h, { ...token5h, percentage: 22 }, { ...credit5h, percentage: 88 }]), [
      ["token_5h:tokens_limit", 12], ["token_5h", 98],
      ["token_5h:tokens_limit:2", 22], ["token_5h:2", 88],
    ]);
  });
  it("generated suffixes cannot claim an existing window ID", async () => {
    const explicitlyNamed = { type: "token_5h:tokens_limit", percentage: 44 };
    assert.deepEqual(await windowsFor([token5h, credit5h, explicitlyNamed]), [
      ["token_5h:tokens_limit:2", 12], ["token_5h", 98], ["token_5h:tokens_limit", 44],
    ]);
  });
});
