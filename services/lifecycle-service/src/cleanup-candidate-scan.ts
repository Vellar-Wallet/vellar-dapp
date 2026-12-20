// Cleanup-candidate scan + action-time revalidation (#971).
//
// The lifecycle service flags low-activity classic accounts as merge/close
// candidates. The hazard: an account genuinely inactive AT SCAN TIME can
// receive an incoming payment before the user ever acts on the suggestion.
// If the planner trusted the stale scan result, it could guide the user to
// close an account that has since become active again.
//
// The rule this module enforces: candidacy is a SNAPSHOT, never a verdict.
// `scanCleanupCandidates` produces candidates; `revalidateCleanupCandidate`
// re-reads activity at action time and reports the account as reactivated
// whenever its most recent activity no longer satisfies the inactivity
// threshold — regardless of what the scan saw.
//
// Activity is read through the injected `AccountActivityReader` seam (the
// production implementation queries Horizon payments/effects); tests supply
// a fake. `lastActivityAtMs` of undefined means "no recorded activity" —
// treated as maximally inactive.

export interface CleanupCandidate {
  accountId: string;
  /** When the scan flagged this account (ms epoch). */
  flaggedAtMs: number;
  /** Why it was flagged, e.g. "inactive". */
  reason: string;
}

export interface AccountActivityReader {
  /**
   * Timestamp (ms epoch) of the account's most recent on-chain activity —
   * e.g. the latest incoming payment or effect. `undefined` = no recorded
   * activity at all.
   */
  lastActivityAtMs(accountId: string): Promise<number | undefined>;
}

export interface CleanupScanOptions {
  /** An account is a candidate only if its last activity is older than this. */
  inactivityThresholdMs: number;
  /** Injectable clock (tests). Default Date.now. */
  now?: () => number;
}

function isInactive(lastActivityAtMs: number | undefined, thresholdMs: number, nowMs: number): boolean {
  if (lastActivityAtMs === undefined) return true;
  return nowMs - lastActivityAtMs >= thresholdMs;
}

/**
 * Scan `accountIds` and return the ones whose last activity is older than
 * `inactivityThresholdMs`. Order follows the input order.
 */
export async function scanCleanupCandidates(
  accountIds: readonly string[],
  reader: AccountActivityReader,
  options: CleanupScanOptions,
): Promise<CleanupCandidate[]> {
  const now = options.now ?? Date.now;
  const nowMs = now();
  const candidates: CleanupCandidate[] = [];
  for (const accountId of accountIds) {
    const lastActivity = await reader.lastActivityAtMs(accountId);
    if (isInactive(lastActivity, options.inactivityThresholdMs, nowMs)) {
      candidates.push({ accountId, flaggedAtMs: nowMs, reason: "inactive" });
    }
  }
  return candidates;
}

export type CleanupRevalidation =
  | { status: "still-inactive"; candidate: CleanupCandidate }
  | { status: "reactivated"; accountId: string; lastActivityAtMs: number }
  | { status: "unknown"; accountId: string };

/**
 * Re-check a flagged candidate at action time. A fresh activity read that
 * shows recent activity — e.g. a payment that landed after the scan —
 * reports "reactivated" so the caller must drop the suggestion rather than
 * plan a merge/close against stale data. A failed read reports "unknown";
 * callers should treat that as "do not proceed" (fail closed).
 */
export async function revalidateCleanupCandidate(
  candidate: CleanupCandidate,
  reader: AccountActivityReader,
  options: CleanupScanOptions,
): Promise<CleanupRevalidation> {
  const now = options.now ?? Date.now;
  let lastActivityAtMs: number | undefined;
  try {
    lastActivityAtMs = await reader.lastActivityAtMs(candidate.accountId);
  } catch {
    return { status: "unknown", accountId: candidate.accountId };
  }

  if (isInactive(lastActivityAtMs, options.inactivityThresholdMs, now())) {
    return { status: "still-inactive", candidate };
  }
  // Reaching here means lastActivityAtMs is defined and recent (undefined
  // activity is always inactive).
  return {
    status: "reactivated",
    accountId: candidate.accountId,
    lastActivityAtMs: lastActivityAtMs!,
  };
}
