import { describe, expect, it } from "vitest";
import type { BudgetLimits } from "@vellar/service-kit";
import {
  consumeSponsorBudget,
  createInMemorySpendBudget,
  sponsorBudgetLimitsFromEnv,
} from "./sponsor-budget";
import { SubmissionError } from "./relayer";

// The sponsor budget is a check-then-act debit: the simulation-derived fee is
// only known after prepareTransaction, and N concurrent sponsored txs can each
// fit the REMAINING budget while together overspending it. The in-memory
// SpendBudget must serialize same-(line, network) debits so at most the
// requests that fit are admitted — mirroring the pg advisory-lock contract in
// packages/service-kit/src/pg-budget.ts.

const LIMITS: Record<"sponsor" | "deploy" | "create", BudgetLimits> = {
  sponsor: { maxStroops: 1_000_000n, maxCount: 500 },
  deploy: { maxStroops: 200_000_000n, maxCount: 20 },
  create: { maxCount: 30 },
};

describe("createInMemorySpendBudget", () => {
  it("admits spend under the ceiling and refuses once it is reached", async () => {
    const budget = createInMemorySpendBudget({ windowMs: 3_600_000, limits: LIMITS });
    expect(
      (await budget.tryConsume({ line: "sponsor", network: "testnet", stroops: 1_000_000n })).ok,
    ).toBe(true);
    const over = await budget.tryConsume({
      line: "sponsor",
      network: "testnet",
      stroops: 1n,
    });
    expect(over).toEqual({ ok: false, reason: "budget_exceeded" });
  });

  it("CONCURRENCY: two requests that each fit but together exceed the budget — only one succeeds", async () => {
    // Remaining budget is 600k stroops; two concurrent sponsored txs of 400k
    // each would overspend it (800k > 600k) if the debit were a racy
    // check-then-act. Fired in the same tick so neither can observe the
    // other's debit before deciding.
    const budget = createInMemorySpendBudget({
      windowMs: 3_600_000,
      limits: {
        ...LIMITS,
        sponsor: { maxStroops: 600_000n, maxCount: 500 },
      },
    });
    const [a, b] = await Promise.all([
      budget.tryConsume({ line: "sponsor", network: "testnet", stroops: 400_000n }),
      budget.tryConsume({ line: "sponsor", network: "testnet", stroops: 400_000n }),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect([a, b].filter((r) => !r.ok)).toEqual([
      { ok: false, reason: "budget_exceeded" },
    ]);
  });

  it("CONCURRENCY: N racing requests admit exactly the number that fit", async () => {
    const budget = createInMemorySpendBudget({
      windowMs: 3_600_000,
      limits: {
        ...LIMITS,
        sponsor: { maxStroops: 1_000_000n, maxCount: 500 },
      },
    });
    const N = 10;
    const results = await Promise.all(
      Array.from({ length: N }, () =>
        budget.tryConsume({ line: "sponsor", network: "testnet", stroops: 300_000n }),
      ),
    );
    // 300k each, 1M ceiling → exactly 3 fit (900k), the rest are refused.
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => !r.ok)).toHaveLength(N - 3);
  });

  it("serializes per (line, network): a different network's budget is unaffected", async () => {
    const budget = createInMemorySpendBudget({
      windowMs: 3_600_000,
      limits: { ...LIMITS, sponsor: { maxStroops: 500_000n, maxCount: 500 } },
    });
    await budget.tryConsume({ line: "sponsor", network: "testnet", stroops: 500_000n });
    const mainnet = await budget.tryConsume({
      line: "sponsor",
      network: "mainnet",
      stroops: 500_000n,
    });
    expect(mainnet.ok).toBe(true);
  });

  it("expires debits outside the rolling window", async () => {
    let clock = new Date("2026-12-20T00:00:00.000Z");
    const budget = createInMemorySpendBudget({
      windowMs: 60_000,
      limits: { ...LIMITS, sponsor: { maxStroops: 500_000n, maxCount: 500 } },
      now: () => clock,
    });
    await budget.tryConsume({ line: "sponsor", network: "testnet", stroops: 500_000n });
    // Within the window: refused.
    expect(
      (await budget.tryConsume({ line: "sponsor", network: "testnet", stroops: 1n })).ok,
    ).toBe(false);
    // Past the window: the old debit no longer counts.
    clock = new Date("2026-12-20T00:02:00.000Z");
    expect(
      (await budget.tryConsume({ line: "sponsor", network: "testnet", stroops: 500_000n })).ok,
    ).toBe(true);
  });

  it("enforces the count ceiling on count-only lines", async () => {
    const budget = createInMemorySpendBudget({
      windowMs: 3_600_000,
      limits: { ...LIMITS, create: { maxCount: 2 } },
    });
    expect((await budget.tryConsume({ line: "create", network: "testnet", stroops: 0n })).ok).toBe(
      true,
    );
    expect((await budget.tryConsume({ line: "create", network: "testnet", stroops: 0n })).ok).toBe(
      true,
    );
    expect((await budget.tryConsume({ line: "create", network: "testnet", stroops: 0n })).ok).toBe(
      false,
    );
  });
});

describe("consumeSponsorBudget (sponsor debit wrapper)", () => {
  it("is a no-op when no budget or network is wired", async () => {
    await expect(consumeSponsorBudget("100", undefined, undefined)).resolves.toBeUndefined();
  });

  it("debits the sponsor line with the simulation-derived fee", async () => {
    const budget = createInMemorySpendBudget({ windowMs: 3_600_000, limits: LIMITS });
    await expect(consumeSponsorBudget("400000", budget, "testnet")).resolves.toBeUndefined();
    // The 400k debit is now on the ledger: a second 700k exceeds the 1M ceiling.
    await expect(consumeSponsorBudget("700000", budget, "testnet")).rejects.toMatchObject({
      code: "sponsor_budget_exceeded",
    });
  });

  it("fails closed when the budget throws", async () => {
    const budget = {
      tryConsume: async () => {
        throw new Error("db down");
      },
    };
    await expect(consumeSponsorBudget("100", budget, "testnet")).rejects.toBeInstanceOf(
      SubmissionError,
    );
  });
});

describe("sponsorBudgetLimitsFromEnv", () => {
  it("defaults to 50 XLM / 500 calls and honors env overrides", () => {
    const dflt = sponsorBudgetLimitsFromEnv({});
    expect(dflt.maxStroops).toBe(50n * 10_000_000n);
    expect(dflt.maxCount).toBe(500);

    const overridden = sponsorBudgetLimitsFromEnv({
      BUDGET_SPONSOR_MAX_XLM: "2",
      BUDGET_SPONSOR_MAX_COUNT: "10",
    });
    expect(overridden.maxStroops).toBe(20_000_000n);
    expect(overridden.maxCount).toBe(10);
  });
});
