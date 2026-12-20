// Grant expiry sweep (idea.md permission grants): periodically revokes
// permission grants whose expiresAt has passed. The boundary is
// DETERMINISTIC: a grant with expiresAt exactly equal to the sweep's current
// time IS expired — the same `expiresAt <= now` rule OriginPermissionCache
// uses (origin-permission-cache.ts), so "valid through expiresAt" means the
// instant itself is already out. Comparing in epoch milliseconds avoids any
// strict-vs-non-strict string/date ambiguity.
//
// The sweep never lets one bad grant stop the batch: a revoke failure or an
// unparseable expiresAt is recorded per-grant and the sweep continues —
// matching the fail-safe posture of the rest of the service (a sweep that
// aborts on the first error would leave every later grant un-revoked).

export interface SweepableGrant {
  id: string;
  /** ISO-8601 expiry timestamp. */
  expiresAt: string;
}

export interface GrantExpiryStore {
  /** All grants that have not yet been revoked. */
  listActive(): Promise<SweepableGrant[]>;
  /** Revoke a grant by id. */
  revoke(id: string): Promise<void>;
}

export interface SweepFailure {
  grantId: string;
  reason: string;
}

export interface SweepResult {
  /** Grants examined this run. */
  scanned: number;
  /** Grants revoked this run (expiresAt <= now, revoke succeeded). */
  revoked: number;
  /** Grants still valid after this run (expiresAt > now). */
  stillValid: number;
  /** Per-grant failures — revoke errors and unparseable expiresAt. */
  failures: SweepFailure[];
}

/** True when the grant's expiresAt is at or before `nowMs` — i.e. EXPIRED.
 * The equality case is expired by design (see file header). An unparseable
 * timestamp is NOT expired here; the caller reports it as a failure instead
 * of silently revoking or silently keeping it. */
export function isGrantExpired(expiresAt: string, nowMs: number): boolean | undefined {
  const expiresMs = Date.parse(expiresAt);
  if (Number.isNaN(expiresMs)) return undefined;
  return expiresMs <= nowMs;
}

/** Revoke every active grant whose expiresAt <= now. `now` is injectable for
 * deterministic tests; defaults to the wall clock. Per-grant errors are
 * collected into `failures`, never thrown — one bad row must not abort the
 * sweep. */
export async function sweepExpiredGrants(
  store: GrantExpiryStore,
  opts: { now?: () => Date } = {},
): Promise<SweepResult> {
  const nowMs = (opts.now ?? (() => new Date()))().getTime();
  const active = await store.listActive();

  const result: SweepResult = { scanned: active.length, revoked: 0, stillValid: 0, failures: [] };

  for (const grant of active) {
    const expired = isGrantExpired(grant.expiresAt, nowMs);
    if (expired === undefined) {
      result.failures.push({ grantId: grant.id, reason: `unparseable expiresAt: ${grant.expiresAt}` });
      continue;
    }
    if (!expired) {
      result.stillValid++;
      continue;
    }
    try {
      await store.revoke(grant.id);
      result.revoked++;
    } catch (err) {
      result.failures.push({
        grantId: grant.id,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return result;
}
