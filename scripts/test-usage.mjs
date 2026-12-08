import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, onTestFinished, test, vi } from "vite-plus/test";

import { describeLimit, zcodeUsageRegistration } from "../server/usage.ts";

// Offline regression tests for the GLM usage parser in server/usage.ts:
// no credentials, no network. ZCODE_HOME points at a throwaway fake config
// and global fetch is stubbed, so the full discover → fetch → report path
// runs end-to-end against synthetic quota payloads.

// --- describeLimit: current, legacy, MCP, and unknown shapes -------------
const expectations = [
  // Real current payloads: CREDIT_LIMIT with numeric unit (3 = hour, 6 = week).
  [
    { type: "CREDIT_LIMIT", unit: 3, number: 5, percentage: 27, nextResetTime: 1792863679566 },
    { id: "token_5h", label: "5-hour", shortLabel: "5h", summary: true },
  ],
  [
    { type: "CREDIT_LIMIT", unit: 6, number: 1, percentage: 27, nextResetTime: 1793248996981 },
    { id: "token_week", label: "Weekly", shortLabel: "wk", summary: true },
  ],
  // String-encoded numbers from JSON must parse the same.
  [{ type: "CREDIT_LIMIT", unit: "3", number: "5" }, { id: "token_5h", label: "5-hour", shortLabel: "5h", summary: true }],
  [{ type: "TOKENS_LIMIT", number: "7" }, { id: "token_week", label: "Weekly", shortLabel: "wk", summary: true }],
  // Legacy TOKENS_LIMIT naming stays pinned: known, other, and missing numbers.
  [{ type: "TOKENS_LIMIT", number: 5 }, { id: "token_5h", label: "5-hour", shortLabel: "5h", summary: true }],
  [{ type: "TOKENS_LIMIT", number: 7 }, { id: "token_week", label: "Weekly", shortLabel: "wk", summary: true }],
  [{ type: "TOKENS_LIMIT", number: 8 }, { id: "token_8", label: "Token 8h", shortLabel: "8h", summary: false }],
  [{ type: "TOKENS_LIMIT" }, { id: "token", label: "Token", shortLabel: "", summary: false }],
  // Explicit period metadata also takes precedence on token quotas (#4).
  [{ type: "TOKENS_LIMIT", unit: 3, number: 5 }, { id: "token_5h", label: "5-hour", shortLabel: "5h", summary: true }],
  [{ type: "TOKENS_LIMIT", unit: 6, number: 1 }, { id: "token_week", label: "Weekly", shortLabel: "wk", summary: true }],
  [{ type: "TOKENS_LIMIT", unit: 6, number: 5 }, { id: "tokens_limit_u6_n5", label: "TOKENS_LIMIT", shortLabel: "", summary: false }],
  [{ type: "TOKENS_LIMIT", unit: "new", number: 7 }, { id: "tokens_limit_n7", label: "TOKENS_LIMIT", shortLabel: "", summary: false }],
  [{ type: "CREDIT_LIMIT", unit: null, number: false }, { id: "credit_limit", label: "CREDIT_LIMIT", shortLabel: "", summary: false }],
  [{ type: "MCP_LIMIT" }, { id: "mcp", label: "MCP", shortLabel: "mcp", summary: false }],
  [{ type: "TIME_LIMIT" }, { id: "mcp", label: "MCP", shortLabel: "mcp", summary: false }],
  // Unseen shapes: deterministic type+unit+number ids, verbatim label.
  [
    { type: "CREDIT_LIMIT", unit: 4, number: 2 },
    { id: "credit_limit_u4_n2", label: "CREDIT_LIMIT", shortLabel: "", summary: false },
  ],
  [
    { type: "CREDIT_LIMIT", unit: 3, number: 8 },
    { id: "credit_limit_u3_n8", label: "CREDIT_LIMIT", shortLabel: "", summary: false },
  ],
  [
    { type: "SOMETHING_NEW", unit: 9, number: 4 },
    { id: "something_new_u9_n4", label: "SOMETHING_NEW", shortLabel: "", summary: false },
  ],
  // Partial fallback: only one of unit/number present still disambiguates.
  [{ type: "CREDIT_LIMIT", unit: 4 }, { id: "credit_limit_u4", label: "CREDIT_LIMIT", shortLabel: "", summary: false }],
  [{ type: "CREDIT_LIMIT", number: 2 }, { id: "credit_limit_n2", label: "CREDIT_LIMIT", shortLabel: "", summary: false }],
  // A type with no unit/number keeps the legacy type-only id.
  [{ type: "OTHER_LIMIT" }, { id: "other_limit", label: "OTHER_LIMIT", shortLabel: "", summary: false }],
];
describe("describeLimit", () => {
  test.each(expectations)("parses %j", (limit, expected) => {
    assert.deepStrictEqual(describeLimit(limit), expected);
  });

  test("assigns distinct and deterministic IDs to quota shapes", () => {
    const shapes = [
      { type: "CREDIT_LIMIT", unit: 3, number: 5 },
      { type: "CREDIT_LIMIT", unit: 6, number: 1 },
      { type: "CREDIT_LIMIT", unit: 4, number: 2 },
      { type: "CREDIT_LIMIT", unit: 3, number: 8 },
    ];
    const ids = shapes.map((shape) => describeLimit(shape).id);
    assert.equal(new Set(ids).size, ids.length, `window ids collide: ${ids.join(", ")}`);
    assert.deepStrictEqual(shapes.map((shape) => describeLimit(shape).id), ids);
  });
});

// --- End-to-end: discover → fetch against a stubbed quota endpoint -------
test("discovers the official provider and reports distinct quota windows", async () => {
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
  let requested;
  vi.stubGlobal("fetch", async (url, init) => {
    requested = { url, auth: init?.headers?.Authorization };
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  });

  const reg = zcodeUsageRegistration();
  assert.deepStrictEqual([reg.id, reg.label], ["zcode", "ZCode"], "registration id/label");

  const accounts = await reg.discover({ kind: "global" });
  // With an official-host provider present, it is selected over the
  // official-host-less fallback candidate.
  assert.deepStrictEqual(accounts.map((account) => account.label), ["glm"], "discovered providers");

  const report = await reg.fetch(accounts[0].input);
  assert.equal(report.status, "available", "report status");
  assert.equal(report.planLabel, "Pro", "plan label");
  assert.deepStrictEqual(
    report.windows.map((window) => [window.id, window.label, window.summary, window.usedPct, window.resetsAt]),
    [
      ["token_5h", "5-hour", true, 27, new Date(1792863679566).toISOString()],
      ["token_week", "Weekly", true, 27, new Date(1793248996981).toISOString()],
      // windowFromUsedPct omits falsy optional fields, so the MCP window's
      // summary:false is absent (undefined) on the produced window.
      ["mcp", "MCP", undefined, 50, new Date(1792863679566).toISOString()],
    ],
  );
  assert.equal(requested.url, "https://api.z.ai/api/monitor/usage/quota/limit", "request url");
  assert.equal(requested.auth, "Bearer fake-key", "auth header");

  // Two CREDIT_LIMIT windows with different unit/number must both appear —
  // the regression this fix exists for.
  const windowIds = report.windows.map((window) => window.id);
  assert.equal(new Set(windowIds).size, windowIds.length, `report windows collide: ${windowIds.join(", ")}`);
});
