"use client";

// Signer weight editor for multi-sig accounts (#998).
//
// Stellar accounts carry three thresholds — low < medium < high — and each
// signer has a weight. An operation is authorized when the summed weight of
// its signers meets the operation's threshold class. The TOTAL weight
// available across all signers therefore bounds which operation classes
// remain possible AT ALL:
//
//  - total >= high   → every operation class possible
//  - total >= medium → low + medium ops only
//  - total >= low    → low-threshold ops only
//  - total < low     → NO operation can ever be authorized — the account
//                      is bricked for spending (only threshold-0 ops like
//                      allowTrust with low threshold… none qualify)
//
// `weightConfigurationWarnings` computes the achievable classes and
// returns warnings the editor surfaces BEFORE submission — an edit that
// silently drops total weight below a threshold boundary creates an
// inconsistent account where some operation classes become impossible.

export interface SignerWeight {
  signerId: string;
  label: string;
  weight: number;
}

export interface AccountThresholds {
  low: number;
  medium: number;
  high: number;
}

export type OperationClass = "low" | "medium" | "high";

export interface WeightConfigurationAnalysis {
  totalWeight: number;
  /** Operation classes still authorizable with the current total. */
  achievable: OperationClass[];
  /** Operation classes that became impossible. */
  unreachable: OperationClass[];
  warnings: string[];
}

export function analyzeWeightConfiguration(
  signers: readonly SignerWeight[],
  thresholds: AccountThresholds,
): WeightConfigurationAnalysis {
  const totalWeight = signers.reduce((sum, s) => sum + s.weight, 0);

  const achievable: OperationClass[] = [];
  const unreachable: OperationClass[] = [];
  const classes: Array<[OperationClass, number]> = [
    ["low", thresholds.low],
    ["medium", thresholds.medium],
    ["high", thresholds.high],
  ];
  for (const [name, threshold] of classes) {
    if (totalWeight >= threshold) achievable.push(name);
    else unreachable.push(name);
  }

  const warnings: string[] = [];
  if (totalWeight < thresholds.low) {
    warnings.push(
      "Total signer weight is below the LOW threshold — no spend or manage-data operation can be authorized. This account would be unable to transact.",
    );
  } else if (unreachable.length > 0) {
    warnings.push(
      `Total signer weight (${totalWeight}) only reaches the ${achievable.join(" + ")} threshold${achievable.length === 1 ? "" : "s"} — ${unreachable.join(", ").toUpperCase()} operations will be impossible.`,
    );
  }

  return { totalWeight, achievable, unreachable, warnings };
}

/** Editor for per-signer weights with live threshold analysis. */
export function SignerWeightEditor({
  signers,
  thresholds,
  onChange,
}: {
  signers: readonly SignerWeight[];
  thresholds: AccountThresholds;
  onChange: (signerId: string, weight: number) => void;
}) {
  const analysis = analyzeWeightConfiguration(signers, thresholds);
  return (
    <section className="rounded-xl border p-5">
      <h2 className="text-lg font-semibold">Signer weights</h2>
      <p className="mt-1 text-sm opacity-70">
        Thresholds — low {thresholds.low}, medium {thresholds.medium}, high{" "}
        {thresholds.high}. Total weight: {analysis.totalWeight}.
      </p>
      <ul className="mt-3 space-y-2">
        {signers.map((s) => (
          <li key={s.signerId} className="flex items-center justify-between">
            <label htmlFor={`w-${s.signerId}`} className="text-sm">
              {s.label}
            </label>
            <input
              id={`w-${s.signerId}`}
              type="number"
              min={0}
              value={s.weight}
              onChange={(e) => onChange(s.signerId, Number(e.target.value))}
              className="w-20 rounded border px-2 py-1 text-sm"
            />
          </li>
        ))}
      </ul>
      {analysis.warnings.map((w) => (
        <p key={w} role="alert" className="mt-3 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {w}
        </p>
      ))}
    </section>
  );
}
