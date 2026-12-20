import { describe, expect, it } from "vitest";
import { estimateFeeStroops, FeeEstimationError } from "./fee-estimation";

// Fee estimation must never return a zero/negative fee for degenerate input —
// that would surface at Horizon as a confusing rejection far from the actual
// problem (a tx with no operations). Invalid operation counts get an explicit,
// coded error at the estimation step instead.

describe("estimateFeeStroops", () => {
  it("prices a transaction linearly in its operation count", () => {
    const one = estimateFeeStroops({ operationCount: 1 });
    const three = estimateFeeStroops({ operationCount: 3 });
    expect(one.feeStroops).toBe("100");
    expect(three.feeStroops).toBe("300");
    expect(three.congestionSurcharge).toBe(0);
  });

  it("honors a custom per-operation base fee", () => {
    expect(
      estimateFeeStroops({ operationCount: 2, baseFeeStroops: "10000" }).feeStroops,
    ).toBe("20000");
  });

  it("applies a congestion surcharge on top of the operation total", () => {
    // 100 * 4 ops * 1.5 = 600 stroops.
    expect(
      estimateFeeStroops({ operationCount: 4, congestionSurcharge: 0.5 }).feeStroops,
    ).toBe("600");
    // 100 * 1 op * 3 = 300 stroops under heavy congestion.
    expect(
      estimateFeeStroops({ operationCount: 1, congestionSurcharge: 2 }).feeStroops,
    ).toBe("300");
  });

  it("rounds the surcharge UP to whole stroops — never under-quotes", () => {
    // 333 stroops base * 1 op * (1 + 0.5) = 499.5 → must round up to 500.
    expect(
      estimateFeeStroops({ operationCount: 1, baseFeeStroops: "333", congestionSurcharge: 0.5 })
        .feeStroops,
    ).toBe("500");
  });

  it("rejects a transaction with ZERO operations — explicit error, not a zero fee", () => {
    let thrown: unknown;
    try {
      estimateFeeStroops({ operationCount: 0 });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(FeeEstimationError);
    expect(thrown).toMatchObject({ code: "fee_estimation_invalid_operations" });
  });

  it.each([-3, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid operation count %s",
    (operationCount) => {
      expect(() => estimateFeeStroops({ operationCount })).toThrow(FeeEstimationError);
      expect(() => estimateFeeStroops({ operationCount })).toThrow(
        /at least one operation/,
      );
    },
  );

  it("rejects a negative or non-finite congestion surcharge", () => {
    expect(() =>
      estimateFeeStroops({ operationCount: 1, congestionSurcharge: -0.1 }),
    ).toThrow(FeeEstimationError);
    expect(() =>
      estimateFeeStroops({ operationCount: 1, congestionSurcharge: Number.NaN }),
    ).toThrow(FeeEstimationError);
  });

  it("always returns a positive integer stroops string for valid input", () => {
    for (const opCount of [1, 7, 250]) {
      const { feeStroops } = estimateFeeStroops({ operationCount: opCount });
      expect(feeStroops).toMatch(/^[0-9]+$/);
      expect(BigInt(feeStroops)).toBeGreaterThan(0n);
    }
  });
});
