import type { VerificationJobInput } from "./verify";

// Dead-letter replay (backoff.ts MAX_ATTEMPTS policy; security-audit.md M7):
// jobs parked in 'dead_letter' after exhausting their attempts can be
// replayed — e.g. after an operator fixes the underlying cause. A replayed
// payload may reference a resource that existed when the job first failed but
// has since been deleted (a policy template, a source archive, ...). That must
// surface as a clear not-found outcome and send the entry BACK to the DLQ —
// never an unhandled throw that could take down the replay worker.
//
// Every per-entry failure is contained: replayDeadLetterQueue processes the
// whole batch and reports per-record outcomes; only a failure of the store
// itself (can't even list entries) propagates.

export type ReplayOutcome =
  /** Resource still exists; the job was re-queued for another build attempt. */
  | "requeued"
  /** The payload's referenced resource is gone — kept in the DLQ. */
  | "not_found"
  /** Replay itself failed (store/enqueue error) — kept in the DLQ. */
  | "error";

export interface ReplayResult {
  recordId: string;
  outcome: ReplayOutcome;
  /** Human-readable reason for not_found/error outcomes. */
  detail?: string;
}

export interface DeadLetteredJob {
  recordId: string;
  job: VerificationJobInput;
}

export interface DlqReplayDeps {
  /** List up to `limit` dead-lettered entries, oldest first. */
  listDeadLettered(limit: number): Promise<DeadLetteredJob[]>;
  /** Return a dead-lettered entry to 'submitted' for another attempt. */
  requeue(recordId: string): Promise<void>;
  /** Keep the entry in 'dead_letter', recording why the replay didn't take. */
  failAgain(recordId: string, reason: string): Promise<void>;
  /** True while every resource the job payload references still exists.
   * Implementations map the payload's refs (repo/archive/policy) to their
   * backing store; a missing resource returns false, a store error throws —
   * both are handled per-entry. */
  resourceExists(job: VerificationJobInput): Promise<boolean>;
}

export interface ReplaySummary {
  scanned: number;
  requeued: number;
  notFound: number;
  errors: number;
  results: ReplayResult[];
}

const DEFAULT_REPLAY_BATCH = 100;

/** Replay dead-lettered verification jobs. Per-entry outcomes:
 *  - resource gone        → failAgain("referenced_resource_not_found"), stays DLQ
 *  - resource present     → requeue() back to 'submitted'
 *  - any thrown error     → failAgain(<message>), stays DLQ; the batch continues
 * A deleted/missing resource is a normal, expected replay outcome — reported
 * as not_found, never thrown. */
export async function replayDeadLetterQueue(
  deps: DlqReplayDeps,
  opts: { limit?: number } = {},
): Promise<ReplaySummary> {
  const entries = await deps.listDeadLettered(opts.limit ?? DEFAULT_REPLAY_BATCH);
  const results: ReplayResult[] = [];

  for (const entry of entries) {
    const result = await replayOne(deps, entry);
    results.push(result);
  }

  return {
    scanned: entries.length,
    requeued: results.filter((r) => r.outcome === "requeued").length,
    notFound: results.filter((r) => r.outcome === "not_found").length,
    errors: results.filter((r) => r.outcome === "error").length,
    results,
  };
}

async function replayOne(deps: DlqReplayDeps, entry: DeadLetteredJob): Promise<ReplayResult> {
  try {
    const exists = await deps.resourceExists(entry.job);
    if (!exists) {
      const detail = "referenced resource no longer exists";
      await deps.failAgain(entry.recordId, detail);
      return { recordId: entry.recordId, outcome: "not_found", detail };
    }
    await deps.requeue(entry.recordId);
    return { recordId: entry.recordId, outcome: "requeued" };
  } catch (err) {
    // Contain per-entry failures: a poisoned DLQ entry must not crash the
    // replay worker or block the rest of the batch. Keep it in the DLQ with
    // the reason recorded.
    const detail = err instanceof Error ? err.message : String(err);
    try {
      await deps.failAgain(entry.recordId, detail);
    } catch {
      // failAgain itself failing leaves the row dead_lettered anyway — the
      // default state — so there is nothing further to do.
    }
    return { recordId: entry.recordId, outcome: "error", detail };
  }
}
