// Balance sweep plan for account cleanup (#987).
//
// The cleanup/merge flow sweeps every asset off a source account before it
// can be merged or closed. Trustlines are the subtle part: EVERY trustline
// must be removed, including zero-balance ones — and a zero-balance
// trustline to an AUTH_REQUIRED asset is NOT removable the same way as a
// normal one. The issuer can re-authorize or the account may need an
// explicit auth flow before `changeTrust` removal is accepted, so the plan
// must surface `requiresAuthorization` as a distinct step requirement
// rather than assuming uniform removal.
//
// Stellar trustline flags (Horizon `flags` field on the balance record):
//   AUTH_REQUIRED          = 1  — holder must be authorized to hold
//   AUTH_REVOCABLE         = 2
//   AUTH_IMMUTABLE         = 4
//   AUTH_CLAWBACK_ENABLED  = 8

export const TRUSTLINE_FLAG_AUTH_REQUIRED = 1;

export interface SweepTrustline {
  asset: string; // e.g. "USDC:GA..." or "native"
  /** Balance in the asset's smallest unit, as a decimal string. */
  balance: string;
  /** Issuer-set trustline flags (Horizon balance record `flags`). */
  flags?: number;
}

export interface SweepStep {
  type: "send_asset" | "remove_trustline";
  asset: string;
  /** Present for send_asset steps. */
  amount?: string;
  /** True when removal needs issuer authorization handling first
   * (AUTH_REQUIRED flag set) — the executor must not treat this as a
   * plain zero-balance trustline removal. */
  requiresAuthorization?: boolean;
}

export interface BalanceSweepPlan {
  steps: SweepStep[];
  /** Trustlines needing authorization-aware removal. */
  authorizationRequired: string[];
}

/**
 * Build the ordered sweep plan: send positive balances out, then remove
 * every trustline — zero-balance ones included — flagging AUTH_REQUIRED
 * removals so the executor handles them authorization-aware.
 */
export function buildBalanceSweepPlan(
  trustlines: readonly SweepTrustline[],
): BalanceSweepPlan {
  const steps: SweepStep[] = [];
  const authorizationRequired: string[] = [];

  for (const tl of trustlines) {
    const isNative = tl.asset === "native";
    const balance = BigInt(tl.balance || "0");

    if (!isNative && balance > 0n) {
      steps.push({ type: "send_asset", asset: tl.asset, amount: tl.balance });
    }

    if (!isNative) {
      // EVERY non-native trustline gets a removal step — including
      // zero-balance ones; an account cannot be merged/closed with trustlines
      // still open.
      const authRequired = (tl.flags ?? 0) & TRUSTLINE_FLAG_AUTH_REQUIRED;
      if (authRequired) {
        authorizationRequired.push(tl.asset);
        steps.push({
          type: "remove_trustline",
          asset: tl.asset,
          requiresAuthorization: true,
        });
      } else {
        steps.push({ type: "remove_trustline", asset: tl.asset });
      }
    }
  }

  // Native XLM is swept last (it funds the fees for everything above).
  const native = trustlines.find((tl) => tl.asset === "native");
  if (native && BigInt(native.balance || "0") > 0n) {
    steps.push({ type: "send_asset", asset: "native", amount: native.balance });
  }

  return { steps, authorizationRequired };
}
