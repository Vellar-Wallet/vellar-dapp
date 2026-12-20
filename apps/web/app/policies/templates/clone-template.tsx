"use client";

// Clone a deployed policy template (#973).
//
// Cloning duplicates an existing policy's definition as the starting point
// for a new one. The hazard: the source definition can reference contract
// addresses — allowlisted token contracts, a bound registry, a pinned wasm
// instance — that existed on the network the source was deployed to but do
// NOT exist on the currently selected network (e.g. cloning a mainnet
// template while on testnet). Carrying those references forward produces a
// clone that only fails at deployment time, far from the cause.
//
// `clonePolicyTemplate` therefore validates every contract reference
// against the CURRENT network BEFORE producing the clone, via the injected
// `contractExists` seam, and throws `CloneValidationError` listing every
// missing address up front. The clone itself is a deep copy — no shared
// mutable state with the source.

/** A deployed policy being used as a clone source. */
export interface CloneableTemplate {
  name: string;
  /** The policy definition to duplicate (shape is policy-service's concern). */
  definition: unknown;
  /**
   * Contract addresses (C… strkeys) the definition depends on: allowlisted
   * contracts, bound token, attestation registry, etc. The caller extracts
   * these from the definition; this module only validates them.
   */
  contractReferences: string[];
}

/** Thrown when one or more referenced contracts don't exist on the current
 * network. `missing` lists every absent address so the UI can name them all
 * at once rather than failing one-by-one. */
export class CloneValidationError extends Error {
  readonly missing: string[];

  constructor(missing: string[]) {
    super(
      `Cannot clone template: ${missing.length} referenced contract${missing.length === 1 ? "" : "s"} do not exist on the current network: ${missing.join(", ")}`,
    );
    this.name = "CloneValidationError";
    this.missing = missing;
  }
}

export interface CloneTemplateDeps {
  /**
   * On-chain existence check bound to the CURRENT network by the caller —
   * e.g. `(contractId) => lookup.exists(contractId)` for the selected
   * network. Must return false for well-formed-but-absent addresses.
   */
  contractExists(contractId: string): Promise<boolean>;
}

/**
 * Validate the source's contract references against the current network and
 * return an independent clone of the template. Throws CloneValidationError
 * — before any clone is produced — when references are missing.
 */
export async function clonePolicyTemplate(
  source: CloneableTemplate,
  deps: CloneTemplateDeps,
): Promise<CloneableTemplate> {
  const missing: string[] = [];
  // Check every reference; collect ALL misses so the error is complete.
  const results = await Promise.all(
    source.contractReferences.map(async (contractId) => ({
      contractId,
      exists: await deps.contractExists(contractId),
    })),
  );
  for (const { contractId, exists } of results) {
    if (!exists) missing.push(contractId);
  }
  if (missing.length > 0) {
    throw new CloneValidationError(missing);
  }

  return {
    name: source.name,
    // Deep copy: the clone must not share mutable definition state with the
    // source template (a later edit to one must not leak into the other).
    definition: structuredClone(source.definition),
    contractReferences: [...source.contractReferences],
  };
}
