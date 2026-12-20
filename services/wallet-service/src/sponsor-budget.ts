import {
  budgetLimitsFromEnv,
  type BudgetLimits,
  type BudgetLine,
  type BudgetNetwork,
  type ConsumeRequest,
  type ConsumeResult,
  type SpendBudget,
} from "@vellar/service-kit";
import { SubmissionError } from "./relayer";

// Sponsor-budget debit logic for sponsored transactions (security-audit.md
// H1/M2/FIX 3). The Postgres-backed SpendBudget (service-kit pg-budget)
// serializes same-(line, network) callers on a pg advisory lock; this module
// provides the in-memory counterpart with the SAME atomic check-and-record
// contract for dev/test, plus the consumeSponsorBudget wrapper the sponsor
// submit path calls once the simulation-derived fee is known.
//
// Atomicity: each tryConsume chains onto a per-(line, network) promise tail,
// and the ceiling check + ledger append happen in one synchronous section —
// no await between read and write — so two concurrent requests that each fit
// individually but together exceed the remaining budget cannot both pass.

export interface InMemoryBudgetConfig {
  windowMs: number;
  limits: Record<BudgetLine, BudgetLimits>;
  now?: () => Date;
}

interface LedgerEntry {
  at: number;
  stroops: bigint;
  count: number;
}

/** SpendBudget backed by an in-memory rolling-window ledger. NOT durable —
 * use only where losing the ledger on restart is acceptable (tests/dev); the
 * production wiring fails closed via createUnavailableBudget instead
 * (index.ts). */
export function createInMemorySpendBudget(config: InMemoryBudgetConfig): SpendBudget {
  const now = config.now ?? (() => new Date());
  const ledger = new Map<string, LedgerEntry[]>();
  // Per-key serialization tail: tryConsume calls for the same (line, network)
  // run strictly one-after-another; different keys never block each other.
  const tails = new Map<string, Promise<unknown>>();

  function consume(req: ConsumeRequest): ConsumeResult {
    const limits = config.limits[req.line];
    const addCount = req.count ?? 1;
    const at = now().getTime();
    const windowStart = at - config.windowMs;
    const key = `${req.line}:${req.network}`;

    const entries = (ledger.get(key) ?? []).filter((e) => e.at > windowStart);
    ledger.set(key, entries);

    const priorStroops = entries.reduce((sum, e) => sum + e.stroops, 0n);
    const priorCount = entries.reduce((sum, e) => sum + e.count, 0);

    const withinCount = priorCount + addCount <= limits.maxCount;
    const withinStroops =
      limits.maxStroops === undefined || priorStroops + req.stroops <= limits.maxStroops;
    if (!withinCount || !withinStroops) {
      return { ok: false, reason: "budget_exceeded" };
    }

    entries.push({ at, stroops: req.stroops, count: addCount });
    return { ok: true };
  }

  return {
    tryConsume(req) {
      const key = `${req.line}:${req.network}`;
      const prior = tails.get(key) ?? Promise.resolve();
      const run = prior.then(() => consume(req));
      // Keep the tail alive even when a consume throws so later callers are
      // not wedged behind a rejected promise.
      tails.set(
        key,
        run.then(
          () => undefined,
          () => undefined,
        ),
      );
      return run;
    },
  };
}

/** Convenience: the wallet-service sponsor-line limits from env, same vars
 * index.ts uses (BUDGET_SPONSOR_MAX_XLM / BUDGET_SPONSOR_MAX_COUNT). */
export function sponsorBudgetLimitsFromEnv(
  env: Record<string, string | undefined> = process.env,
): BudgetLimits {
  return budgetLimitsFromEnv(
    { maxXlmVar: "BUDGET_SPONSOR_MAX_XLM", maxCountVar: "BUDGET_SPONSOR_MAX_COUNT" },
    { defaultMaxXlm: 50, defaultMaxCount: 500 },
    env,
  );
}

/** Consume the sponsor budget line for a fee, or throw
 * SubmissionError("sponsor_budget_exceeded"). No-op when no budget is wired.
 * FAILS CLOSED: a refusal OR an accounting error blocks the submission. Pure of
 * RPC so it is unit-testable. */
export async function consumeSponsorBudget(
  feeStroops: string,
  budget: SpendBudget | undefined,
  network: BudgetNetwork | undefined,
): Promise<void> {
  if (!budget || !network) return;
  let allowed: boolean;
  try {
    const r = await budget.tryConsume({ line: "sponsor", network, stroops: BigInt(feeStroops) });
    allowed = r.ok;
  } catch {
    allowed = false; // fail closed
  }
  if (!allowed) {
    throw new SubmissionError(
      "Sponsor spend budget reached; try again later.",
      "sponsor_budget_exceeded",
    );
  }
}
