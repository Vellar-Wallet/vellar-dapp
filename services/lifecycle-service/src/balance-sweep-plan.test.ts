import { describe, expect, it } from "vitest";
import {
  buildBalanceSweepPlan,
  TRUSTLINE_FLAG_AUTH_REQUIRED,
} from "./balance-sweep-plan";

describe("buildBalanceSweepPlan (#987)", () => {
  it("flags a zero-balance AUTH_REQUIRED trustline for authorization-aware removal", () => {
    const plan = buildBalanceSweepPlan([
      { asset: "USDC:GAIssuer", balance: "0", flags: TRUSTLINE_FLAG_AUTH_REQUIRED },
      { asset: "native", balance: "10" },
    ]);

    const removal = plan.steps.find((s) => s.asset === "USDC:GAIssuer");
    expect(removal).toMatchObject({
      type: "remove_trustline",
      requiresAuthorization: true,
    });
    expect(plan.authorizationRequired).toEqual(["USDC:GAIssuer"]);
  });

  it("treats a zero-balance trustline WITHOUT auth flags as a plain removal", () => {
    const plan = buildBalanceSweepPlan([
      { asset: "EURT:GAIssuer", balance: "0", flags: 0 },
    ]);
    const removal = plan.steps.find((s) => s.asset === "EURT:GAIssuer");
    expect(removal).toMatchObject({ type: "remove_trustline" });
    expect(removal?.requiresAuthorization).toBeUndefined();
    expect(plan.authorizationRequired).toEqual([]);
  });

  it("still emits a removal step for zero-balance trustlines — they cannot be skipped", () => {
    const plan = buildBalanceSweepPlan([
      { asset: "USDC:GA", balance: "0" },
      { asset: "EURT:GB", balance: "0" },
    ]);
    const removals = plan.steps.filter((s) => s.type === "remove_trustline");
    expect(removals.map((s) => s.asset)).toEqual(["USDC:GA", "EURT:GB"]);
  });

  it("sends positive balances before removing their trustlines, native last", () => {
    const plan = buildBalanceSweepPlan([
      { asset: "USDC:GA", balance: "500" },
      { asset: "native", balance: "20" },
      { asset: "EURT:GB", balance: "0" },
    ]);
    const types = plan.steps.map((s) => `${s.type}:${s.asset}`);
    expect(types).toEqual([
      "send_asset:USDC:GA",
      "remove_trustline:USDC:GA",
      "remove_trustline:EURT:GB",
      "send_asset:native",
    ]);
  });
});
