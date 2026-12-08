import { z } from "zod";

import {
  unavailable,
  windowFromUsedPct,
  toneFromUsedPct,
} from "@getpaseo/plugin/server/usage";
import type { UsageAccount, UsageReport, UsageSourceRegistration } from "@getpaseo/plugin/server/usage";
import { AccountRequestError, accountRequest, activeAccount, assertCurrent, quotaAuthorization } from "./accounts.js";
import type { Account } from "./accounts.js";

const QUOTA_PATH = "/api/monitor/usage/quota/limit";

const inputSchema = z.object({ account: z.string() }).strict();

interface RawLimit {
  type?: unknown;
  unit?: unknown;
  number?: unknown;
  usage?: unknown;
  remaining?: unknown;
  currentValue?: unknown;
  percentage?: unknown;
  nextResetTime?: unknown;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || value.trim() === "")) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function clampPercent(value: number | null): number | null {
  if (value === null) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

// Fallback chain mirrors the bridge: absolute remaining/current counters,
// then used/total, then the legacy percentage field (treated as USED percent).
function usedPercentOf(limit: RawLimit): number | null {
  const remaining = asFiniteNumber(limit.remaining);
  const current = asFiniteNumber(limit.currentValue);
  const usage = asFiniteNumber(limit.usage);
  const totalFromParts = remaining !== null && current !== null ? remaining + current : null;
  const total = totalFromParts !== null && totalFromParts > 0 ? totalFromParts : usage;
  if (total !== null && total > 0) {
    if (remaining !== null && remaining >= 0 && remaining <= total) {
      return clampPercent(100 - (remaining / total) * 100);
    }
    if (current !== null && current >= 0 && current <= total) {
      return clampPercent((current / total) * 100);
    }
  }
  return clampPercent(asFiniteNumber(limit.percentage));
}

function periodNumber(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || value.trim() === "")) return null;
  return asFiniteNumber(value);
}

// The current API reports unit + number (3 = hour, 6 = week) on token or
// credit limits. Older token limits omit unit and use 5/7 for these windows.
// Keep their ids stable so existing pins work across both formats.
export function describeLimit(limit: RawLimit): { id: string; label: string; shortLabel: string; summary: boolean } {
  const type = typeof limit.type === "string" ? limit.type : "";
  if (type === "MCP_LIMIT" || type === "TIME_LIMIT") {
    return { id: "mcp", label: "MCP", shortLabel: "mcp", summary: false };
  }

  const number = periodNumber(limit.number);
  const unit = periodNumber(limit.unit);
  const legacyToken = type === "TOKENS_LIMIT" && limit.unit === undefined;
  if (type === "TOKENS_LIMIT" || type === "CREDIT_LIMIT") {
    if (number === 5 && (unit === 3 || legacyToken)) {
      return { id: "token_5h", label: "5-hour", shortLabel: "5h", summary: true };
    }
    if ((unit === 6 && number === 1) || (legacyToken && number === 7)) {
      return { id: "token_week", label: "Weekly", shortLabel: "wk", summary: true };
    }
    if (legacyToken) {
      if (number !== null) {
        return { id: `token_${number}`, label: `Token ${number}h`, shortLabel: `${number}h`, summary: false };
      }
      return { id: "token", label: "Token", shortLabel: "", summary: false };
    }
  }
  const fallback = type || "Quota";
  const id = [fallback.toLowerCase()];
  if (unit !== null) id.push(`u${unit}`);
  if (number !== null) id.push(`n${number}`);
  return { id: id.join("_"), label: fallback, shortLabel: "", summary: false };
}

function assignQuotaWindowIds(items: { type: string; window: ReturnType<typeof windowFromUsedPct> }[]) {
  const canonicalTypes = new Map<string, string>();
  for (const { type, window } of items) {
    if (!canonicalTypes.has(window.id) || type === "CREDIT_LIMIT") {
      canonicalTypes.set(window.id, type);
    }
  }

  const usedIds = new Set(canonicalTypes.keys());
  const assignedCanonical = new Set<string>();
  const nextSequence = new Map<string, number>();
  return items.map(({ type, window }) => {
    const canonical = canonicalTypes.get(window.id) === type;
    if (canonical && !assignedCanonical.has(window.id)) {
      assignedCanonical.add(window.id);
      return window;
    }

    const baseId = canonical ? window.id : `${window.id}:${type.toLowerCase() || "quota"}`;
    let id = baseId;
    let sequence = nextSequence.get(baseId) ?? 2;
    while (usedIds.has(id)) {
      id = `${baseId}:${sequence++}`;
    }
    nextSequence.set(baseId, sequence);
    usedIds.add(id);
    return { ...window, id };
  });
}

async function fetchQuota(account: Account, zcodeBin?: string): Promise<UsageReport> {
  // No official host — a custom gateway/local endpoint account: report
  // unavailable WITHOUT sending anything (its key never leaves for quota).
  if (!account.quotaHost) {
    return unavailable({
      kind: "no_quota",
      detail: "the active ZCode provider is not an official Z.ai/BigModel endpoint",
    });
  }
  let payload: unknown;
  try {
    const authorization = await quotaAuthorization(account, zcodeBin);
    assertCurrent(account);
    payload = await accountRequest(account, `${account.quotaHost}${QUOTA_PATH}`, {
      method: "GET",
      headers: { Accept: "application/json, text/plain, */*", Authorization: authorization },
    }, "quota");
    assertCurrent(account);
  } catch (error) {
    if (!(error instanceof AccountRequestError)) return { status: "error", error: "quota_request_failed" };
    if (error.status === 401 || error.status === 403 || error.status === 429) {
      return unavailable({ kind: "rejected", status: error.status });
    }
    if (error.code === "account_changed" || error.code === "project_location_unavailable") {
      return unavailable({ kind: "no_quota", detail: error.code });
    }
    return { status: "error", error: error.code };
  }
  const body = payload as { success?: unknown; data?: { level?: unknown; limits?: unknown } };
  if (body?.success !== true || !Array.isArray(body.data?.limits)) {
    return unavailable({ kind: "no_quota", detail: "quota endpoint reported no limits" });
  }
  const items = body.data.limits
    .map((raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
      const limit = raw as RawLimit;
      const used = usedPercentOf(limit);
      if (used === null) return undefined;
      const { id, label, shortLabel, summary } = describeLimit(limit);
      const resetsMs = asFiniteNumber(limit.nextResetTime);
      const resetDate = resetsMs !== null ? new Date(resetsMs) : null;
      return {
        type: typeof limit.type === "string" ? limit.type : "",
        window: windowFromUsedPct({
          id,
          label,
          shortLabel,
          summary,
          utilizationPct: used,
          resetsAt: resetDate && Number.isFinite(resetDate.getTime()) ? resetDate.toISOString() : null,
          tone: toneFromUsedPct(used),
        }),
      };
    })
    .filter((w): w is NonNullable<typeof w> => w !== undefined);
  if (items.length === 0) {
    return unavailable({ kind: "no_quota", detail: "no computable quota windows" });
  }
  const level = typeof body.data.level === "string" ? body.data.level : undefined;
  return { status: "available", ...(level ? { planLabel: level } : {}), windows: assignQuotaWindowIds(items) };
}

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
