import { describe, expect, it } from "vitest";
import { createGrantAuditTrail } from "./grant-audit-trail";

describe("grant audit trail (#988)", () => {
  it("records create and revoke from the same transaction as two ordered events", () => {
    const trail = createGrantAuditTrail();

    // A fast re-pair: grant G1 is created and revoked inside one logical
    // operation (same transactionId, same millisecond even).
    trail.record({
      grantId: "G1",
      type: "created",
      atMs: 1000,
      transactionId: "tx-repair",
      detail: { actor: "user" },
    });
    trail.record({
      grantId: "G1",
      type: "revoked",
      atMs: 1000,
      transactionId: "tx-repair",
      detail: { reason: "superseded-by-repair" },
    });

    const events = trail.forGrant("G1");
    // BOTH events survive — neither collapsed into the other.
    expect(events.map((e) => e.type)).toEqual(["created", "revoked"]);
    expect(events[0]!.seq).toBeLessThan(events[1]!.seq);
    expect(events.every((e) => e.transactionId === "tx-repair")).toBe(true);
  });

  it("keeps events from different transactions independently ordered", () => {
    const trail = createGrantAuditTrail();
    trail.record({ grantId: "G1", type: "created", atMs: 1, transactionId: "tx1" });
    trail.record({ grantId: "G2", type: "created", atMs: 2, transactionId: "tx2" });
    trail.record({ grantId: "G1", type: "revoked", atMs: 3, transactionId: "tx3" });

    expect(trail.forGrant("G1").map((e) => e.type)).toEqual(["created", "revoked"]);
    expect(trail.forGrant("G2").map((e) => e.type)).toEqual(["created"]);
    // Global order is by record() sequence, not by grant.
    expect(trail.all().map((e) => e.seq)).toEqual([0, 1, 2]);
  });

  it("assigns unique monotonic seqs even for back-to-back same-grant events", () => {
    const trail = createGrantAuditTrail();
    const e1 = trail.record({ grantId: "G", type: "created", atMs: 5 });
    const e2 = trail.record({ grantId: "G", type: "updated", atMs: 5 });
    const e3 = trail.record({ grantId: "G", type: "revoked", atMs: 5 });
    expect(new Set([e1.seq, e2.seq, e3.seq]).size).toBe(3);
    expect(e1.seq).toBeLessThan(e2.seq);
    expect(e2.seq).toBeLessThan(e3.seq);
  });
});
