import { describe, expect, it } from "vitest";
import { ApprovalQuorum } from "./approval-quorum";

describe("ApprovalQuorum (#979)", () => {
  it("counts distinct approvers toward the threshold", () => {
    const q = new ApprovalQuorum(2, ["alice", "bob", "carol"]);
    expect(q.submit("alice")).toMatchObject({ status: "recorded", met: false });
    expect(q.submit("bob")).toMatchObject({ status: "recorded", met: true });
    expect(q.isMet).toBe(true);
    expect(q.approvedBy).toEqual(["alice", "bob"]);
  });

  it("a double-submitted approval counts once, not twice", () => {
    // 2-of-3 quorum: alice approves twice (retry/double-click). If the
    // duplicate counted, alice alone could satisfy the quorum.
    const q = new ApprovalQuorum(2, ["alice", "bob", "carol"]);
    q.submit("alice");
    const second = q.submit("alice");

    expect(second.status).toBe("duplicate");
    expect(second.approvals).toBe(1);
    expect(q.isMet).toBe(false);
    expect(q.approvedBy).toEqual(["alice"]);
  });

  it("duplicate detection survives interleaved approvers", () => {
    const q = new ApprovalQuorum(2, ["alice", "bob"]);
    q.submit("alice");
    q.submit("bob");
    expect(q.submit("alice").status).toBe("duplicate");
    expect(q.submit("bob").status).toBe("duplicate");
    expect(q.approvalCount).toBe(2);
  });

  it("rejects approvals from outside the configured approver set", () => {
    const q = new ApprovalQuorum(1, ["alice"]);
    const res = q.submit("mallory");
    expect(res.status).toBe("unknown-approver");
    expect(res.approvals).toBe(0);
    expect(q.isMet).toBe(false);
    expect(q.approvedBy).toEqual([]);
  });

  it("unanimous quorum requires every configured approver", () => {
    const q = new ApprovalQuorum(3, ["a", "b", "c"]);
    q.submit("a");
    q.submit("b");
    expect(q.isMet).toBe(false);
    q.submit("c");
    expect(q.isMet).toBe(true);
  });

  it("validates constructor arguments", () => {
    expect(() => new ApprovalQuorum(0, ["a"])).toThrow();
    expect(() => new ApprovalQuorum(2, ["a"])).toThrow(); // required > set size
    expect(() => new ApprovalQuorum(1, ["a", "a"])).toThrow(); // dup approvers
    expect(() => new ApprovalQuorum(1.5, ["a"])).toThrow();
  });
});
