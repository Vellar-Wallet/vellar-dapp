// Graceful-shutdown coordinator for the verification build queue (#970).
//
// The build queue (db/pg-queue.ts over Postgres, or an in-memory equivalent)
// has two kinds of jobs at SIGTERM time:
//
//  - QUEUED: submitted but never claimed. They were never marked "building",
//    so there is nothing to restore — a restarted worker simply claims them.
//    The shutdown path must leave them untouched: not failed, not lost.
//  - IN-FLIGHT: claimed by this worker (status "building"). If the process
//    exits without completing them they would sit until the visibility
//    timeout expires and `reapStranded` recovers them — slow, and on a fast
//    restart the row could look wedged. Releasing them back to "submitted"
//    makes the restart pick them up immediately.
//
// `createGracefulBuildQueue` wraps the store with a shutdown latch: once
// SIGTERM arrives, `claim()` returns null so the worker stops taking NEW
// jobs, and `shutdown()` releases every in-flight claim. It deliberately
// knows nothing about queued rows — they need no action, which is exactly
// why the previous "only in-progress jobs were handled" gap couldn't lose
// them either, but this module makes the invariant explicit and testable.

/** The slice of the job store the coordinator needs. Structurally compatible
 * with PgBuildJobQueue's claim/complete/release/fail. */
export interface BuildQueueStore {
  claim(workerId: string): Promise<{ recordId: string } | null>;
  complete(recordId: string, workerId?: string): Promise<boolean>;
  release(recordId: string): Promise<void>;
  fail(recordId: string, error?: string): Promise<void>;
}

export interface GracefulBuildQueue {
  /** Claim the next job, or null when shutting down / queue empty. */
  claim(): Promise<{ recordId: string } | null>;
  /** Mark a claimed job done; forgets it for shutdown release. */
  complete(recordId: string): Promise<boolean>;
  /** Mark a claimed job failed; forgets it for shutdown release. */
  fail(recordId: string, error?: string): Promise<void>;
  /** True once shutdown has begun — the worker should wind down. */
  isShuttingDown(): boolean;
  /**
   * SIGTERM/SIGINT handler entry point. Stops new claims and releases every
   * still-in-flight job back to the claimable state. Queued jobs are never
   * touched — they were never claimed, so restart picks them up as-is.
   * Returns the number of in-flight jobs released. A release failure for one
   * job does not abort the rest (the visibility timeout remains the backstop).
   */
  shutdown(): Promise<{ released: number; releaseFailures: number }>;
}

export interface GracefulBuildQueueOptions {
  store: BuildQueueStore;
  /** Identity recorded on claims (worker id / hostname). */
  workerId: string;
}

export function createGracefulBuildQueue(
  options: GracefulBuildQueueOptions,
): GracefulBuildQueue {
  const { store, workerId } = options;
  const inFlight = new Set<string>();
  let shuttingDown = false;

  return {
    async claim() {
      if (shuttingDown) return null;
      const job = await store.claim(workerId);
      if (job) inFlight.add(job.recordId);
      return job;
    },

    async complete(recordId) {
      inFlight.delete(recordId);
      return store.complete(recordId, workerId);
    },

    async fail(recordId, error) {
      inFlight.delete(recordId);
      await store.fail(recordId, error);
    },

    isShuttingDown() {
      return shuttingDown;
    },

    async shutdown() {
      shuttingDown = true;
      let released = 0;
      let releaseFailures = 0;
      // Snapshot first: release() may synchronously mutate bookkeeping, and a
      // job that completes concurrently is already out of the set.
      for (const recordId of [...inFlight]) {
        try {
          await store.release(recordId);
          inFlight.delete(recordId);
          released++;
        } catch {
          // Leave it claimed: the visibility timeout + reapStranded will
          // recover it. One bad release must not strand the others.
          releaseFailures++;
        }
      }
      return { released, releaseFailures };
    },
  };
}
