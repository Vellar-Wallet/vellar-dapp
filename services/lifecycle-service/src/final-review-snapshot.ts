import type { CleanupPlan } from "@vellar/types";
import type { AccountReader, HorizonAccount, HorizonBalance } from "./horizon";
import { buildCleanupPlan, isClassicAccountId } from "./planner";

// Final pre-execution review snapshot (no-one-click destructive-flow
// requirement): always re-fetches live account state from Horizon so the user
// reviews the current balances and blockers rather than stale planner-time data.

export interface BalanceChange {
  /** Stable asset identifier: "native" or "<assetCode>:<assetIssuer>". */
  assetKey: string;
  assetType: string;
  assetCode?: string;
  assetIssuer?: string;
  /** Balance at planning time, or null if the asset was not present then. */
  plannedBalance: string | null;
  /** Current balance at review time, or null if the asset is no longer present. */
  currentBalance: string | null;
}

export interface FinalReviewSnapshot {
  accountId: string;
  destination: string;
  /** Freshly fetched account state at review time. */
  account: HorizonAccount;
  /** Cleanup plan recomputed from the freshly fetched account state. */
  plan: CleanupPlan;
  /** Current balances from the freshly fetched account. */
  currentBalances: HorizonBalance[];
  /** True when any balance differs from the planner-time balances. */
  balanceChanged: boolean;
  /** Per-asset balance diffs between planning time and review time. */
  balanceChanges: BalanceChange[];
  /** ISO-8601 timestamp when the review snapshot was generated. */
  generatedAt: string;
}

export interface FinalReviewSnapshotInput {
  /** Account being closed and merged (or the CleanupPlan built at planning time). */
  accountId: string;
  /** Classic destination account receiving the merged balance. */
  destination: string;
  /** Optional balances captured at planning time to detect drift before execution. */
  plannedBalances?: HorizonBalance[];
}

function assetKeyFor(balance: HorizonBalance): string {
  if (balance.assetType === "native") return "native";
  return `${balance.assetCode ?? "?"}:${balance.assetIssuer ?? "?"}`;
}

function balancesEqual(a: string, b: string): boolean {
  const numA = Number(a);
  const numB = Number(b);
  if (Number.isFinite(numA) && Number.isFinite(numB)) {
    return numA === numB;
  }
  return a === b;
}

/**
 * Computes per-asset balance differences between the balances observed at
 * planning time and the freshly fetched balances at review time.
 */
export function diffBalances(
  plannedBalances: HorizonBalance[],
  currentBalances: HorizonBalance[],
): BalanceChange[] {
  const plannedMap = new Map<string, HorizonBalance>();
  for (const b of plannedBalances) {
    plannedMap.set(assetKeyFor(b), b);
  }

  const currentMap = new Map<string, HorizonBalance>();
  for (const b of currentBalances) {
    currentMap.set(assetKeyFor(b), b);
  }

  const allKeys = new Set<string>([...plannedMap.keys(), ...currentMap.keys()]);
  const changes: BalanceChange[] = [];

  for (const key of allKeys) {
    const planned = plannedMap.get(key);
    const current = currentMap.get(key);

    if (planned && current) {
      if (!balancesEqual(planned.balance, current.balance)) {
        changes.push({
          assetKey: key,
          assetType: current.assetType,
          assetCode: current.assetCode,
          assetIssuer: current.assetIssuer,
          plannedBalance: planned.balance,
          currentBalance: current.balance,
        });
      }
    } else if (current) {
      changes.push({
        assetKey: key,
        assetType: current.assetType,
        assetCode: current.assetCode,
        assetIssuer: current.assetIssuer,
        plannedBalance: null,
        currentBalance: current.balance,
      });
    } else if (planned) {
      changes.push({
        assetKey: key,
        assetType: planned.assetType,
        assetCode: planned.assetCode,
        assetIssuer: planned.assetIssuer,
        plannedBalance: planned.balance,
        currentBalance: null,
      });
    }
  }

  return changes;
}

/**
 * Generates the final pre-execution review snapshot by re-fetching the
 * account's current state from Horizon rather than reusing stale planner-time
 * balances. Returns `undefined` if the account no longer exists on the network.
 */
export async function generateFinalReviewSnapshot(
  reader: AccountReader,
  input: FinalReviewSnapshotInput,
  now: () => Date = () => new Date(),
): Promise<FinalReviewSnapshot | undefined> {
  const { accountId, destination, plannedBalances } = input;

  if (!isClassicAccountId(accountId)) {
    throw new Error("Cleanup applies to classic (G...) accounts; smart wallets cannot be merged");
  }
  if (!isClassicAccountId(destination)) {
    throw new Error("Merge destination must be a classic (G...) account");
  }
  if (destination === accountId) {
    throw new Error("Destination must differ from the account being closed");
  }

  // Always re-fetch live account state so balance changes between planning and
  // final review are reflected accurately.
  const freshAccount = await reader.getAccount(accountId);
  if (!freshAccount) return undefined;

  const plan = buildCleanupPlan(freshAccount, destination);
  const balanceChanges = plannedBalances
    ? diffBalances(plannedBalances, freshAccount.balances)
    : [];

  return {
    accountId: freshAccount.accountId,
    destination,
    account: freshAccount,
    plan,
    currentBalances: freshAccount.balances,
    balanceChanged: balanceChanges.length > 0,
    balanceChanges,
    generatedAt: now().toISOString(),
  };
}
