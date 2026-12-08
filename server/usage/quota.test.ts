import { describe, expect, it } from "vite-plus/test";

import { describeLimit } from "./quota.js";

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
] satisfies [Parameters<typeof describeLimit>[0], ReturnType<typeof describeLimit>][];

describe("describeLimit", () => {
  it.each(expectations)("parses %j", (limit, expected) => {
    expect(describeLimit(limit)).toStrictEqual(expected);
  });

  it("assigns distinct and deterministic IDs to quota shapes", () => {
    const shapes = [
      { type: "CREDIT_LIMIT", unit: 3, number: 5 },
      { type: "CREDIT_LIMIT", unit: 6, number: 1 },
      { type: "CREDIT_LIMIT", unit: 4, number: 2 },
      { type: "CREDIT_LIMIT", unit: 3, number: 8 },
    ];
    const ids = shapes.map((shape) => describeLimit(shape).id);
    expect(new Set(ids).size, `window ids collide: ${ids.join(", ")}`).toBe(ids.length);
    expect(shapes.map((shape) => describeLimit(shape).id)).toStrictEqual(ids);
  });
});
