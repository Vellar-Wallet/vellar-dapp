// Fee estimation for wallet transactions (technical-doc.md §5.x): a suggested
// fee derived from the operation count and current network congestion, used
// to pre-fill the fee field before the wallet signs. Fees are stroops
// (1 XLM = 10,000,000 stroops), carried as decimal strings like the sponsor
// path's fee handling — never floats.
//
// Degenerate input fails loudly HERE, not later at Horizon: a transaction
// with zero (or negative, fractional, non-finite) operations is a bug in the
// caller — e.g. a tx envelope constructed but not yet populated — and gets an
// explicit FeeEstimationError rather than a zero/negative fee that would be
// rejected on submission with a confusing error far from the cause.

export class FeeEstimationError extends Error {
  readonly code: string;

  constructor(message: string, code = "fee_estimation_failed") {
    super(message);
    this.name = "FeeEstimationError";
    this.code = code;
  }
}

export interface FeeEstimateOptions {
  /** Number of operations in the transaction. Must be a positive integer —
   * a tx with zero operations is rejected, not priced at zero. */
  operationCount: number;
  /** Per-operation base fee in stroops. Defaults to 100 stroops
   * (0.00001 XLM), the classic Stellar minimum-ish unit fee scale. */
  baseFeeStroops?: string;
  /** Congestion surcharge as a fraction >= 0 added on top of the base total
   * (e.g. 0.5 = +50%, 2 = triple). Derived by the caller from ledger fee
   * stats; defaults to 0 (no congestion). */
  congestionSurcharge?: number;
}

export interface FeeEstimate {
  /** Suggested fee in stroops (decimal string). Always a positive integer. */
  feeStroops: string;
  /** The congestion surcharge actually applied (fraction, >= 0). */
  congestionSurcharge: number;
}

const DEFAULT_BASE_FEE_STROOPS = 100n;

/** Estimate a transaction fee from its operation count and congestion.
 * Throws FeeEstimationError("fee_estimation_invalid_operations") for a
 * non-positive-integer operationCount and
 * FeeEstimationError("fee_estimation_invalid_congestion") for a negative or
 * non-finite surcharge — both are caller bugs, surfaced immediately. */
export function estimateFeeStroops(options: FeeEstimateOptions): FeeEstimate {
  const { operationCount } = options;
  if (!Number.isInteger(operationCount) || operationCount <= 0) {
    throw new FeeEstimationError(
      `Cannot estimate a fee for ${operationCount} operations — a transaction must contain at least one operation.`,
      "fee_estimation_invalid_operations",
    );
  }

  const surcharge = options.congestionSurcharge ?? 0;
  if (!Number.isFinite(surcharge) || surcharge < 0) {
    throw new FeeEstimationError(
      `Invalid congestion surcharge ${surcharge} — must be a finite number >= 0.`,
      "fee_estimation_invalid_congestion",
    );
  }

  const baseFeeStroops = BigInt(options.baseFeeStroops ?? DEFAULT_BASE_FEE_STROOPS.toString());
  const scaled = baseFeeStroops * BigInt(operationCount);
  if (surcharge === 0) return { feeStroops: scaled.toString(), congestionSurcharge: 0 };
  // fee = scaled * (1 + surcharge), computed in micro-stroop units and rounded
  // UP to whole stroops — under-quoting a fee risks the tx being outbid;
  // over-quoting by <1 stroop is free. Always > 0 for valid input.
  const multiplierMicro = 1_000_000n + BigInt(Math.round(surcharge * 1_000_000));
  const feeStroops = (scaled * multiplierMicro + 999_999n) / 1_000_000n;
  return { feeStroops: feeStroops.toString(), congestionSurcharge: surcharge };
}
