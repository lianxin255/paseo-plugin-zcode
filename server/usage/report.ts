import { unavailable } from "@getpaseo/plugin/server/usage";
import type { UsageReport } from "@getpaseo/plugin/server/usage";

import { AccountRequestError, accountRequest, assertCurrent, quotaAuthorization } from "../accounts/request.js";
import type { Account } from "../accounts/types.js";
import { parseQuotaReport } from "./quota.js";

const QUOTA_PATH = "/api/monitor/usage/quota/limit";

export async function fetchQuota(account: Account, zcodeBin?: string): Promise<UsageReport> {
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
  return parseQuotaReport(payload);
}
