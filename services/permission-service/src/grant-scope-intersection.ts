import {
  CONNECT_GRANT_CAPABILITIES,
  hasCapability,
  type Capability,
  type PermissionGrant,
} from "@vellar/provider-sdk";

/**
 * Policy for resolving the effective capability set when multiple grants exist
 * for the same `(origin, accountId, network)` tuple (for example, after a
 * re-connect that did not fully clear a prior grant record).
 *
 * - `"union"` (default): the dApp may use any capability present in at least
 *   one matching grant. Matches `hasCapability` in `@vellar/provider-sdk` so
 *   scope calculation and per-capability enforcement always agree.
 * - `"intersection"`: the dApp may use only capabilities present in every
 *   matching grant (least-privilege overlap).
 */
export type GrantMergePolicy = "union" | "intersection";

export interface ComputeEffectiveScopeOptions {
  policy?: GrantMergePolicy;
}

export interface EffectivePermissionScope {
  origin: string;
  accountId: string;
  network: string;
  policy: GrantMergePolicy;
  capabilities: Capability[];
  matchingGrantCount: number;
}

const VALID_POLICIES: ReadonlySet<string> = new Set<GrantMergePolicy>(["union", "intersection"]);

function canonicalizeCapabilities(capabilities: Iterable<Capability>): Capability[] {
  const present = new Set<Capability>(capabilities);
  return CONNECT_GRANT_CAPABILITIES.filter((cap) => present.has(cap));
}

function validatePolicy(policy: GrantMergePolicy): void {
  if (!VALID_POLICIES.has(policy)) {
    throw new RangeError(`Unsupported grant merge policy: ${String(policy)}`);
  }
}

/**
 * Computes the deterministic effective permission scope for `(origin, accountId, network)`
 * across all matching grants.
 *
 * The result is independent of grant record order and per-grant capability order,
 * preventing enforcement from depending on whichever duplicate grant happens to be
 * read first. Grants belonging to other origins, accounts, or networks are ignored.
 */
export function computeEffectivePermissionScope(
  grants: readonly PermissionGrant[],
  origin: string,
  accountId: string,
  network: string,
  options: ComputeEffectiveScopeOptions = {},
): EffectivePermissionScope {
  const policy: GrantMergePolicy = options.policy ?? "union";
  validatePolicy(policy);

  const matching = grants.filter(
    (g) => g.origin === origin && g.accountId === accountId && g.network === network,
  );

  if (matching.length === 0) {
    return {
      origin,
      accountId,
      network,
      policy,
      capabilities: [],
      matchingGrantCount: 0,
    };
  }

  let effective: Set<Capability>;
  if (policy === "union") {
    effective = new Set<Capability>();
    for (const grant of matching) {
      for (const cap of grant.capabilities) {
        effective.add(cap);
      }
    }
  } else {
    effective = new Set<Capability>(matching[0]!.capabilities);
    for (let i = 1; i < matching.length; i += 1) {
      const next = new Set<Capability>(matching[i]!.capabilities);
      for (const cap of effective) {
        if (!next.has(cap)) {
          effective.delete(cap);
        }
      }
    }
  }

  return {
    origin,
    accountId,
    network,
    policy,
    capabilities: canonicalizeCapabilities(effective),
    matchingGrantCount: matching.length,
  };
}

/**
 * Checks whether `capability` is allowed under the effective permission scope
 * for `(origin, accountId, network)` using the given merge policy.
 *
 * Under the default `"union"` policy, this delegates to `@vellar/provider-sdk`'s
 * `hasCapability` so enforcement checks remain unified across the workspace.
 */
export function hasEffectiveCapability(
  grants: readonly PermissionGrant[],
  origin: string,
  accountId: string,
  network: string,
  capability: Capability,
  options: ComputeEffectiveScopeOptions = {},
): boolean {
  const policy: GrantMergePolicy = options.policy ?? "union";
  validatePolicy(policy);

  if (policy === "union") {
    return hasCapability(grants, origin, accountId, network, capability);
  }

  const scope = computeEffectivePermissionScope(grants, origin, accountId, network, { policy });
  return scope.capabilities.includes(capability);
}
