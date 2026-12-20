import { describe, expect, it, vi } from "vitest";
import {
  revalidateCleanupCandidate,
  scanCleanupCandidates,
  type AccountActivityReader,
  type CleanupCandidate,
} from "./cleanup-candidate-scan";

const THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const NOW = 1_800_000_000_000;

function readerWith(activity: Record<string, number | undefined>): AccountActivityReader {
  return {
    lastActivityAtMs: vi.fn(async (accountId: string) => activity[accountId]),
  };
}

const opts = { inactivityThresholdMs: THRESHOLD_MS, now: () => NOW };

describe("scanCleanupCandidates", () => {
  it("flags accounts whose last activity is older than the threshold", async () => {
    const reader = readerWith({
      inactive: NOW - THRESHOLD_MS - 1,
      boundary: NOW - THRESHOLD_MS, // exactly at threshold ⇒ inactive (>=)
      active: NOW - THRESHOLD_MS + 1,
      never: undefined,
    });
    const candidates = await scanCleanupCandidates(
      ["inactive", "boundary", "active", "never"],
      reader,
      opts,
    );
    expect(candidates.map((c) => c.accountId)).toEqual(["inactive", "boundary", "never"]);
    expect(candidates[0]).toMatchObject({ flaggedAtMs: NOW, reason: "inactive" });
  });

  it("returns an empty list when nothing is inactive", async () => {
    const reader = readerWith({ a: NOW });
    await expect(scanCleanupCandidates(["a"], reader, opts)).resolves.toEqual([]);
  });
});

describe("revalidateCleanupCandidate (#971)", () => {
  const candidate: CleanupCandidate = {
    accountId: "GOLD",
    flaggedAtMs: NOW - 60_000,
    reason: "inactive",
  };

  it("reports reactivated when a payment landed between scan and action", async () => {
    // Scan saw the account as inactive; by action time a payment arrived —
    // lastActivity is now recent, so the suggestion must be dropped.
    const reader = readerWith({ GOLD: NOW - 5 * 60_000 }); // paid 5 min ago
    const result = await revalidateCleanupCandidate(candidate, reader, opts);
    expect(result).toEqual({
      status: "reactivated",
      accountId: "GOLD",
      lastActivityAtMs: NOW - 5 * 60_000,
    });
  });

  it("keeps still-inactive when nothing changed since the scan", async () => {
    const reader = readerWith({ GOLD: NOW - THRESHOLD_MS - 1 });
    const result = await revalidateCleanupCandidate(candidate, reader, opts);
    expect(result.status).toBe("still-inactive");
  });

  it("fails closed as unknown when the activity read throws", async () => {
    const reader: AccountActivityReader = {
      lastActivityAtMs: vi.fn(async () => {
        throw new Error("horizon unreachable");
      }),
    };
    const result = await revalidateCleanupCandidate(candidate, reader, opts);
    expect(result).toEqual({ status: "unknown", accountId: "GOLD" });
  });

  it("treats exactly-at-threshold activity as inactive (deterministic boundary)", async () => {
    const reader = readerWith({ GOLD: NOW - THRESHOLD_MS });
    const result = await revalidateCleanupCandidate(candidate, reader, opts);
    expect(result.status).toBe("still-inactive");
  });
});
