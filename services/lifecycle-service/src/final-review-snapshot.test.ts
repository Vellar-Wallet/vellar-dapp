import { describe, expect, it, vi } from "vitest";
import type { AccountReader, HorizonAccount } from "./horizon";
import { buildCleanupPlan } from "./planner";
import { diffBalances, generateFinalReviewSnapshot } from "./final-review-snapshot";

const G1 = "GCMCEGOUVALP2H6LTY7IPUUMSFKDQUMK3SDU5DI7LETNEZZKHRIIALKM";
const G2 = "GDQNY3PBOJOKYZSRMK2S7LHHGWZIUISD4QORETLMXEWXBI7KFZZMKTL3";
const ISSUER = "GAQDNEHYHTNCGJN5HBS7L7NVIV7LM6HIKXNFDAM7ZLLJFNLAT4QVJKAC";

function makeAccount(overrides: Partial<HorizonAccount> = {}): HorizonAccount {
  return {
    accountId: G1,
    sequence: "103720918407888896",
    balances: [{ assetType: "native", balance: "100.0000000" }],
    dataKeys: [],
    offers: [],
    openOffers: 0,
    ...overrides,
  };
}

describe("generateFinalReviewSnapshot", () => {
  it("re-fetches current balance when native balance changed between planner step and review step", async () => {
    const plannedAccount = makeAccount({
      balances: [{ assetType: "native", balance: "100.0000000" }],
    });
    const freshAccount = makeAccount({
      sequence: "103720918407888897",
      balances: [{ assetType: "native", balance: "145.5000000" }],
    });

    // Planner step ran with plannedAccount
    const initialPlan = buildCleanupPlan(plannedAccount, G2);
    expect(initialPlan.mergeReady).toBe(true);

    const getAccount = vi.fn().mockResolvedValue(freshAccount);
    const reader: AccountReader = { getAccount };
    const fixedNow = () => new Date("2026-12-21T12:00:00.000Z");

    const snapshot = await generateFinalReviewSnapshot(
      reader,
      {
        accountId: initialPlan.accountId,
        destination: initialPlan.destination,
        plannedBalances: plannedAccount.balances,
      },
      fixedNow,
    );

    expect(getAccount).toHaveBeenCalledTimes(1);
    expect(getAccount).toHaveBeenCalledWith(G1);
    expect(snapshot).toBeDefined();
    expect(snapshot?.currentBalances).toEqual([{ assetType: "native", balance: "145.5000000" }]);
    expect(snapshot?.account.sequence).toBe("103720918407888897");
    expect(snapshot?.balanceChanged).toBe(true);
    expect(snapshot?.balanceChanges).toEqual([
      {
        assetKey: "native",
        assetType: "native",
        assetCode: undefined,
        assetIssuer: undefined,
        plannedBalance: "100.0000000",
        currentBalance: "145.5000000",
      },
    ]);
    expect(snapshot?.plan.mergeReady).toBe(true);
    expect(snapshot?.generatedAt).toBe("2026-12-21T12:00:00.000Z");
  });

  it("recomputes blockers and mergeReady when a new non-zero token balance arrives before review", async () => {
    const plannedAccount = makeAccount({
      balances: [{ assetType: "native", balance: "50.0000000" }],
    });
    const freshAccount = makeAccount({
      balances: [
        { assetType: "native", balance: "50.0000000" },
        {
          assetType: "credit_alphanum4",
          assetCode: "USDC",
          assetIssuer: ISSUER,
          balance: "25.0000000",
        },
      ],
    });

    const initialPlan = buildCleanupPlan(plannedAccount, G2);
    expect(initialPlan.mergeReady).toBe(true);

    const reader: AccountReader = { getAccount: vi.fn().mockResolvedValue(freshAccount) };
    const snapshot = await generateFinalReviewSnapshot(reader, {
      accountId: G1,
      destination: G2,
      plannedBalances: plannedAccount.balances,
    });

    expect(snapshot).toBeDefined();
    expect(snapshot?.balanceChanged).toBe(true);
    expect(snapshot?.balanceChanges).toEqual([
      {
        assetKey: `USDC:${ISSUER}`,
        assetType: "credit_alphanum4",
        assetCode: "USDC",
        assetIssuer: ISSUER,
        plannedBalance: null,
        currentBalance: "25.0000000",
      },
    ]);
    expect(snapshot?.plan.mergeReady).toBe(false);
    expect(snapshot?.plan.blockers.map((b) => b.type)).toEqual(["balance", "trustline"]);
  });

  it("reflects cleared token balances and flips mergeReady to true when trustline is removed", async () => {
    const plannedAccount = makeAccount({
      balances: [
        { assetType: "native", balance: "50.0000000" },
        {
          assetType: "credit_alphanum4",
          assetCode: "USDC",
          assetIssuer: ISSUER,
          balance: "10.0000000",
        },
      ],
    });
    const freshAccount = makeAccount({
      balances: [{ assetType: "native", balance: "50.0000000" }],
    });

    const reader: AccountReader = { getAccount: vi.fn().mockResolvedValue(freshAccount) };
    const snapshot = await generateFinalReviewSnapshot(reader, {
      accountId: G1,
      destination: G2,
      plannedBalances: plannedAccount.balances,
    });

    expect(snapshot?.balanceChanged).toBe(true);
    expect(snapshot?.balanceChanges).toEqual([
      {
        assetKey: `USDC:${ISSUER}`,
        assetType: "credit_alphanum4",
        assetCode: "USDC",
        assetIssuer: ISSUER,
        plannedBalance: "10.0000000",
        currentBalance: null,
      },
    ]);
    expect(snapshot?.plan.mergeReady).toBe(true);
    expect(snapshot?.plan.blockers).toEqual([]);
  });

  it("reports balanceChanged as false when re-fetched balances match planner-time balances", async () => {
    const account = makeAccount({
      balances: [{ assetType: "native", balance: "100.0" }],
    });
    const freshAccount = makeAccount({
      balances: [{ assetType: "native", balance: "100.0000000" }],
    });

    const getAccount = vi.fn().mockResolvedValue(freshAccount);
    const reader: AccountReader = { getAccount };
    const snapshot = await generateFinalReviewSnapshot(reader, {
      accountId: G1,
      destination: G2,
      plannedBalances: account.balances,
    });

    expect(getAccount).toHaveBeenCalledTimes(1);
    expect(snapshot?.balanceChanged).toBe(false);
    expect(snapshot?.balanceChanges).toEqual([]);
  });

  it("returns undefined when the account no longer exists at review time", async () => {
    const reader: AccountReader = { getAccount: vi.fn().mockResolvedValue(undefined) };
    const snapshot = await generateFinalReviewSnapshot(reader, {
      accountId: G1,
      destination: G2,
      plannedBalances: [{ assetType: "native", balance: "100.0000000" }],
    });

    expect(snapshot).toBeUndefined();
  });

  it("propagates Horizon fetch errors instead of falling back to stale planner-time balances", async () => {
    const reader: AccountReader = {
      getAccount: vi.fn().mockRejectedValue(new Error("Horizon account fetch failed (503)")),
    };

    await expect(
      generateFinalReviewSnapshot(reader, {
        accountId: G1,
        destination: G2,
        plannedBalances: [{ assetType: "native", balance: "100.0000000" }],
      }),
    ).rejects.toThrow("Horizon account fetch failed (503)");
  });

  it("rejects invalid accountId, invalid destination, or identical source and destination without fetching", async () => {
    const getAccount = vi.fn();
    const reader: AccountReader = { getAccount };

    await expect(
      generateFinalReviewSnapshot(reader, { accountId: "not-a-g-key", destination: G2 }),
    ).rejects.toThrow(/classic/i);

    await expect(
      generateFinalReviewSnapshot(reader, { accountId: G1, destination: "not-a-g-key" }),
    ).rejects.toThrow(/destination/i);

    await expect(
      generateFinalReviewSnapshot(reader, { accountId: G1, destination: G1 }),
    ).rejects.toThrow(/differ/i);

    expect(getAccount).not.toHaveBeenCalled();
  });
});

describe("diffBalances", () => {
  it("returns an empty array when balances are identical", () => {
    const balances = [{ assetType: "native", balance: "10.0000000" }];
    expect(diffBalances(balances, balances)).toEqual([]);
  });
});
