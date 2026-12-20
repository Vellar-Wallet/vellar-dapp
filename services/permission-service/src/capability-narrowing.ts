// Grant capability narrowing (#982).
//
// A dApp can ask to REDUCE an existing permission grant's capabilities —
// narrowing can only ever shrink what a grant already holds, never expand
// it. The edge case: a "narrowing" request whose requested capability set
// has ZERO overlap with the grant's current capabilities. Nothing requested
// is currently held, so there is nothing to narrow — semantically this is
// a NEW grant request, not a narrowing.
//
// Rather than produce an ambiguous mixed result (silently grant nothing?
// silently grant the disjoint set — an expansion!), `narrowGrantCapabilities`
// returns a discriminated result:
//
//  - "narrowed": at least one requested capability is currently held; the
//    result is the INTERSECTION — requested capabilities the grant does not
//    already hold are dropped (narrowing cannot mint new authority).
//  - "no_overlap": the requested set shares nothing with the current grant.
//    The caller must route this to the new-grant flow (fresh consent), not
//    treat it as a narrowing of the existing grant.
//
// Capability identity is exact string equality; duplicates in either input
// are ignored. Order follows the REQUESTED set (dedup, first-seen).

export type CapabilityNarrowing =
  | { status: "narrowed"; capabilities: string[] }
  | { status: "no_overlap"; requested: readonly string[]; current: readonly string[] };

/**
 * Compute the narrowed capability set for a grant.
 *
 * @param current Capabilities the grant currently holds.
 * @param requested Capabilities the dApp asked to narrow TO.
 */
export function narrowGrantCapabilities(
  current: readonly string[],
  requested: readonly string[],
): CapabilityNarrowing {
  const held = new Set(current);
  const narrowed: string[] = [];
  const seen = new Set<string>();
  for (const capability of requested) {
    if (held.has(capability) && !seen.has(capability)) {
      seen.add(capability);
      narrowed.push(capability);
    }
  }
  if (narrowed.length === 0) {
    return { status: "no_overlap", requested, current };
  }
  return { status: "narrowed", capabilities: narrowed };
}
