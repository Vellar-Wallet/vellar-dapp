import { describe, expect, it } from "vitest";
import { simulatePolicy, type PolicyRule } from "./policy-simulation";

const PAYMENT_RULE: PolicyRule = {
  operationType: "payment",
  conditions: [{ field: "amount", operator: "lte", value: 100 }],
};

describe("simulatePolicy (#994)", () => {
  it("allows operations whose rules' conditions pass", () => {
    const result = simulatePolicy([PAYMENT_RULE], [
      { type: "payment", fields: { amount: 50 } },
    ]);
    expect(result.allowed).toBe(true);
  });

  it("denies an operation whose condition evaluates false", () => {
    const result = simulatePolicy([PAYMENT_RULE], [
      { type: "payment", fields: { amount: 500 } },
    ]);
    expect(result.allowed).toBe(false);
    expect(result.deniedOperation).toMatchObject({
      type: "payment",
      reason: "condition_failed",
    });
  });

  it("denies an operation type with NO rule at all — deny-by-default", () => {
    // "invokeContract" appears nowhere in the policy: not a false
    // condition, simply no coverage. It must NOT be silently skipped.
    const result = simulatePolicy([PAYMENT_RULE], [
      { type: "payment", fields: { amount: 10 } },
      { type: "invokeContract", fields: { contract: "CABC" } },
    ]);
    expect(result.allowed).toBe(false);
    expect(result.deniedOperation).toMatchObject({
      index: 1,
      type: "invokeContract",
      reason: "no_matching_rule",
    });
  });

  it("a policy with zero rules denies any non-empty transaction", () => {
    const result = simulatePolicy([], [
      { type: "payment", fields: { amount: 1 } },
    ]);
    expect(result.allowed).toBe(false);
    expect(result.deniedOperation?.reason).toBe("no_matching_rule");
  });

  it("empty transaction is vacuously allowed", () => {
    expect(simulatePolicy([], []).allowed).toBe(true);
    expect(simulatePolicy([PAYMENT_RULE], []).allowed).toBe(true);
  });

  it("denies when a condition references a field the operation lacks", () => {
    const result = simulatePolicy([PAYMENT_RULE], [
      { type: "payment", fields: {} }, // no "amount"
    ]);
    expect(result.allowed).toBe(false);
    expect(result.deniedOperation?.reason).toBe("missing_field");
  });
});
