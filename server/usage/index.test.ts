import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { zcodeUsageRegistration } from "./index.js";

describe("zcodeUsageRegistration", () => {
  it("discovers the official provider and reports distinct quota windows", async () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-usage-test-"));
    onTestFinished(() => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      fs.rmSync(fakeHome, { recursive: true, force: true });
    });
    vi.stubEnv("ZCODE_HOME", fakeHome);
    vi.stubEnv("ZCODE_PROVIDER", undefined);
    fs.mkdirSync(path.join(fakeHome, "v2"));
    fs.writeFileSync(
      path.join(fakeHome, "v2", "config.json"),
      JSON.stringify({
        provider: {
          glm: { enabled: true, options: { apiKey: "fake-key", baseURL: "https://api.z.ai/api/coding/paas/v4" } },
          gateway: { enabled: true, options: { apiKey: "gw-key", baseURL: "http://localhost:9000/v1" } },
        },
      }),
    );

    const payload = {
      success: true,
      data: {
        level: "Pro",
        limits: [
          { type: "CREDIT_LIMIT", unit: 3, number: 5, usage: 1000, remaining: 730, nextResetTime: 1792863679566 },
          { type: "CREDIT_LIMIT", unit: 6, number: 1, currentValue: 27, percentage: 27, nextResetTime: 1793248996981 },
          { type: "MCP_LIMIT", usage: 100, remaining: 50, nextResetTime: 1792863679566 },
        ],
      },
    };
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(payload));
    vi.stubGlobal("fetch", fetch);

    const reg = zcodeUsageRegistration();
    expect([reg.id, reg.label], "registration id/label").toStrictEqual(["zcode", "ZCode"]);

    const accounts = await reg.discover({ kind: "global" });
    // With an official-host provider present, it is selected over the
    // official-host-less fallback candidate.
    expect(accounts.map((account) => account.label), "discovered providers").toStrictEqual(["glm"]);

    const report = await reg.fetch(accounts[0].input);
    expect.assert(report.status === "available", "report status");
    expect(report.planLabel, "plan label").toBe("Pro");
    expect(report.windows.map((window) => [window.id, window.label, window.summary, window.usedPct, window.resetsAt])).toStrictEqual([
      ["token_5h", "5-hour", true, 27, new Date(1792863679566).toISOString()],
      ["token_week", "Weekly", true, 27, new Date(1793248996981).toISOString()],
      // windowFromUsedPct omits falsy optional fields, so the MCP window's
      // summary:false is absent (undefined) on the produced window.
      ["mcp", "MCP", undefined, 50, new Date(1792863679566).toISOString()],
    ]);
    const [url, init] = fetch.mock.lastCall ?? [];
    expect(url, "request url").toBe("https://api.z.ai/api/monitor/usage/quota/limit");
    expect(new Headers(init?.headers).get("Authorization"), "auth header").toBe("Bearer fake-key");

    // Two CREDIT_LIMIT windows with different unit/number must both appear —
    // the regression this fix exists for.
    const windowIds = report.windows.map((window) => window.id);
    expect(new Set(windowIds).size, `report windows collide: ${windowIds.join(", ")}`).toBe(windowIds.length);
  });
});
