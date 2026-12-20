import { createHash } from "node:crypto";

// Constructor-argument validation for policy-contract deployments
// (idea.md §6.2): constructor args are serialized to SCVal and carried in the
// deploy transaction. Soroban caps a contract data ENTRY at 65,536 bytes
// (64 KiB — `contract_data_entry_size_bytes`, a protocol-votable network
// setting; see developers.stellar.org resource-limits). An argument whose
// serialized form exceeds that bound can never be stored on-chain, so it must
// be rejected HERE — at validation time, before the deployment transaction
// is built — rather than failing on-chain with a much less actionable error.
//
// The serialized size is measured on a stable JSON rendering of the arg: it
// is a proxy for the XDR SCVal size (same order of magnitude, always >= the
// semantic content), which is what matters for a pre-flight bound. The check
// is per top-level argument — the entry limit applies per stored value.

/** Soroban `contract_data_entry_size_bytes` on current protocols (64 KiB).
 * Protocol-votable, so callers may override via `maxBytes`. */
export const SOROBAN_CONTRACT_DATA_ENTRY_MAX_BYTES = 65_536;

export class ConstructorArgValidationError extends Error {
  readonly code: string;

  constructor(message: string, code = "constructor_arg_invalid") {
    super(message);
    this.name = "ConstructorArgValidationError";
    this.code = code;
  }
}

/** Deterministic JSON rendering used for sizing: object keys sorted so two
 * semantically identical args measure identically regardless of literal key
 * order. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`,
      );
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Serialized size in bytes of one constructor argument. */
export function constructorArgSizeBytes(arg: unknown): number {
  return Buffer.byteLength(stableStringify(arg), "utf8");
}

/** Validate every top-level constructor argument against the per-entry size
 * cap. Throws ConstructorArgValidationError("constructor_arg_too_large")
 * naming the offending argument and its measured size, or
 * ("constructor_arg_unserializable") for values JSON cannot represent
 * (cycles, BigInt, functions). */
export function validateConstructorArgs(
  args: object,
  opts: { maxBytes?: number } = {},
): void {
  const maxBytes = opts.maxBytes ?? SOROBAN_CONTRACT_DATA_ENTRY_MAX_BYTES;
  for (const [name, arg] of Object.entries(args)) {
    let serialized: string;
    try {
      serialized = stableStringify(arg);
    } catch {
      throw new ConstructorArgValidationError(
        `Constructor argument "${name}" cannot be serialized for on-chain submission.`,
        "constructor_arg_unserializable",
      );
    }
    const size = Buffer.byteLength(serialized, "utf8");
    if (size > maxBytes) {
      const digest = createHash("sha256").update(serialized).digest("hex").slice(0, 12);
      throw new ConstructorArgValidationError(
        `Constructor argument "${name}" serializes to ${size} bytes, exceeding the ` +
          `${maxBytes}-byte Soroban contract data entry limit (sha256:${digest}…). ` +
          `Reduce the argument's size before deploying.`,
        "constructor_arg_too_large",
      );
    }
  }
}
