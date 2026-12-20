import { describe, expect, it } from "vitest";
import { replayDeadLetterQueue, type DeadLetteredJob, type DlqReplayDeps } from "./dlq-replay";
import type { VerificationJobInput } from "./verify";

// DLQ replay must never let one bad entry crash the worker: a payload whose
// referenced resource was deleted after the job first failed replays as a
// clear not-found outcome and goes back to the DLQ — not an unhandled throw.

function job(overrides: Partial<VerificationJobInput> = {}): VerificationJobInput {
  return {
    contractId: "CContract",
    sourceType: "repo",
    repoUrl: "https://example.com/r.git",
    commitHash: "c".repeat(40),
    toolchainVersion: "t",
    buildFlags: [],
    ...overrides,
  };
}

/** In-memory DLQ harness: entries live in a map; requeue flips to submitted,
 * failAgain keeps them dead_lettered with the recorded reason. */
function harness(entries: DeadLetteredJob[], opts: { exists?: (j: VerificationJobInput) => boolean | Promise<boolean> } = {}) {
  const state = new Map<string, "dead_letter" | "submitted">();
  const failureReasons = new Map<string, string>();
  for (const e of entries) state.set(e.recordId, "dead_letter");

  const deps: DlqReplayDeps = {
    async listDeadLettered(limit) {
      return entries.filter((e) => state.get(e.recordId) === "dead_letter").slice(0, limit);
    },
    async requeue(recordId) {
      state.set(recordId, "submitted");
    },
    async failAgain(recordId, reason) {
      failureReasons.set(recordId, reason);
    },
    async resourceExists(j) {
      return opts.exists ? opts.exists(j) : true;
    },
  };
  return { deps, state, failureReasons };
}

describe("replayDeadLetterQueue", () => {
  it("requeues dead-lettered jobs whose resources still exist", async () => {
    const { deps, state } = harness([{ recordId: "r1", job: job() }]);
    const summary = await replayDeadLetterQueue(deps);
    expect(summary).toMatchObject({ scanned: 1, requeued: 1, notFound: 0, errors: 0 });
    expect(summary.results[0]).toEqual({ recordId: "r1", outcome: "requeued" });
    expect(state.get("r1")).toBe("submitted");
  });

  it("returns a not_found outcome and keeps the entry in the DLQ when the referenced resource was deleted", async () => {
    // The job's repo/archive existed when it first failed; it has since been
    // deleted. Replay must report not-found and leave the entry dead-lettered.
    const { deps, state, failureReasons } = harness(
      [{ recordId: "r1", job: job({ sourceArchiveRef: "archive://deleted" }) }],
      { exists: (j) => j.sourceArchiveRef !== "archive://deleted" },
    );
    const summary = await replayDeadLetterQueue(deps);
    expect(summary.results[0]).toMatchObject({ recordId: "r1", outcome: "not_found" });
    expect(summary.results[0]?.detail).toMatch(/no longer exists/);
    expect(state.get("r1")).toBe("dead_letter");
    expect(failureReasons.get("r1")).toMatch(/no longer exists/);
  });

  it("contains a resourceExists failure as an error outcome — the batch continues", async () => {
    const { deps, state, failureReasons } = harness(
      [
        { recordId: "bad", job: job({ contractId: "C1" }) },
        { recordId: "good", job: job({ contractId: "C2" }) },
      ],
      {
        exists: (j) => {
          if (j.contractId === "C1") throw new Error("resource store unavailable");
          return true;
        },
      },
    );
    const summary = await replayDeadLetterQueue(deps);
    expect(summary.scanned).toBe(2);
    expect(summary.errors).toBe(1);
    expect(summary.requeued).toBe(1);
    expect(summary.results.find((r) => r.recordId === "bad")).toMatchObject({
      outcome: "error",
      detail: "resource store unavailable",
    });
    // The poisoned entry stays in the DLQ; the healthy one was requeued.
    expect(state.get("bad")).toBe("dead_letter");
    expect(state.get("good")).toBe("submitted");
    expect(failureReasons.get("bad")).toBe("resource store unavailable");
  });

  it("contains a requeue failure as an error outcome rather than throwing", async () => {
    const entries = [{ recordId: "r1", job: job() }];
    const state = new Map([["r1", "dead_letter" as const]]);
    const deps: DlqReplayDeps = {
      listDeadLettered: async () => entries,
      requeue: async () => {
        throw new Error("queue unavailable");
      },
      failAgain: async () => {},
      resourceExists: async () => true,
    };
    const summary = await replayDeadLetterQueue(deps);
    expect(summary.results[0]).toMatchObject({ recordId: "r1", outcome: "error" });
    expect(state.get("r1")).toBe("dead_letter");
  });

  it("propagates only a failure to LIST the DLQ itself", async () => {
    const deps: DlqReplayDeps = {
      listDeadLettered: async () => {
        throw new Error("dlq store down");
      },
      requeue: async () => {},
      failAgain: async () => {},
      resourceExists: async () => true,
    };
    await expect(replayDeadLetterQueue(deps)).rejects.toThrow("dlq store down");
  });

  it("handles an empty DLQ", async () => {
    const { deps } = harness([]);
    const summary = await replayDeadLetterQueue(deps);
    expect(summary).toMatchObject({ scanned: 0, requeued: 0, notFound: 0, errors: 0 });
  });
});
