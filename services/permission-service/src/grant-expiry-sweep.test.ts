import { describe, expect, it } from "vitest";
import {
  isGrantExpired,
  sweepExpiredGrants,
  type GrantExpiryStore,
  type SweepableGrant,
} from "./grant-expiry-sweep";

// The expiry sweep must treat expiresAt == now DETERMINISTICALLY as expired —
// the same `expiresAt <= now` boundary OriginPermissionCache documents — not
// leave it to a strict-vs-non-strict comparison that could go either way.

const NOW = new Date("2026-12-20T12:00:00.000Z");
const NOW_MS = NOW.getTime();

function iso(offsetMs: number): string {
  return new Date(NOW_MS + offsetMs).toISOString();
}

/** In-memory grant store: revoke() removes the grant from the active set. */
function harness(grants: SweepableGrant[], opts: { failRevoke?: (id: string) => boolean } = {}) {
  const active = new Map(grants.map((g) => [g.id, g]));
  const revoked: string[] = [];
  const store: GrantExpiryStore = {
    async listActive() {
      return [...active.values()];
    },
    async revoke(id) {
      if (opts.failRevoke?.(id)) throw new Error(`revoke failed for ${id}`);
      active.delete(id);
      revoked.push(id);
    },
  };
  return { store, active, revoked };
}

describe("isGrantExpired", () => {
  it("is true at exactly expiresAt == now (boundary is expired, not valid)", () => {
    expect(isGrantExpired(iso(0), NOW_MS)).toBe(true);
  });

  it("is true one millisecond past expiry and false one millisecond before it", () => {
    expect(isGrantExpired(iso(-1), NOW_MS)).toBe(true);
    expect(isGrantExpired(iso(1), NOW_MS)).toBe(false);
  });

  it("returns undefined for an unparseable timestamp", () => {
    expect(isGrantExpired("not-a-date", NOW_MS)).toBeUndefined();
  });
});

describe("sweepExpiredGrants", () => {
  it("revokes a grant whose expiresAt is exactly the sweep's current time", async () => {
    const { store, revoked, active } = harness([{ id: "g-boundary", expiresAt: iso(0) }]);
    const result = await sweepExpiredGrants(store, { now: () => NOW });
    expect(result).toMatchObject({ scanned: 1, revoked: 1, stillValid: 0, failures: [] });
    expect(revoked).toEqual(["g-boundary"]);
    expect(active.has("g-boundary")).toBe(false);
  });

  it("keeps grants expiring after now and revokes those expiring before now", async () => {
    const { store, revoked } = harness([
      { id: "g-past", expiresAt: iso(-60_000) },
      { id: "g-future", expiresAt: iso(60_000) },
    ]);
    const result = await sweepExpiredGrants(store, { now: () => NOW });
    expect(result).toMatchObject({ scanned: 2, revoked: 1, stillValid: 1 });
    expect(revoked).toEqual(["g-past"]);
  });

  it("sweeps deterministically regardless of the expiresAt string format", async () => {
    // Same instant, different ISO spellings — the comparison is on epoch ms.
    const { store, revoked } = harness([
      { id: "g-z", expiresAt: "2026-12-20T12:00:00.000Z" },
      { id: "g-offset", expiresAt: "2026-12-20T13:00:00.000+01:00" },
    ]);
    const result = await sweepExpiredGrants(store, { now: () => NOW });
    expect(result.revoked).toBe(2);
    expect(revoked.sort()).toEqual(["g-offset", "g-z"]);
  });

  it("records an unparseable expiresAt as a failure, not a revoke or a keep", async () => {
    const { store, revoked, active } = harness([{ id: "g-bad", expiresAt: "garbage" }]);
    const result = await sweepExpiredGrants(store, { now: () => NOW });
    expect(result.revoked).toBe(0);
    expect(result.stillValid).toBe(0);
    expect(result.failures).toEqual([
      { grantId: "g-bad", reason: "unparseable expiresAt: garbage" },
    ]);
    expect(revoked).toEqual([]);
    expect(active.has("g-bad")).toBe(true);
  });

  it("continues the sweep when one revoke fails — the rest still get revoked", async () => {
    const { store, active } = harness(
      [
        { id: "g1", expiresAt: iso(-1_000) },
        { id: "g2", expiresAt: iso(-2_000) },
        { id: "g3", expiresAt: iso(-3_000) },
      ],
      { failRevoke: (id) => id === "g2" },
    );
    const result = await sweepExpiredGrants(store, { now: () => NOW });
    expect(result.revoked).toBe(2);
    expect(result.failures).toEqual([{ grantId: "g2", reason: "revoke failed for g2" }]);
    expect(active.has("g2")).toBe(true); // failed revoke stays active for next sweep
    expect(active.has("g1")).toBe(false);
    expect(active.has("g3")).toBe(false);
  });
});
