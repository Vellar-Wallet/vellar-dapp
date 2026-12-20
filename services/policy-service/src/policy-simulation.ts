// Policy simulation against hypothetical transactions (#994).
//
// The simulation endpoint previews whether a transaction WOULD pass a
// policy before it's submitted for real. The edge case: the transaction
// contains an operation TYPE the policy has no rule for at all — not a
// rule that evaluates false, but no coverage whatsoever.
//
// Deny-by-default is the only defensible behavior: a policy expresses
// "these operations are permitted under these conditions". An operation
// type outside that vocabulary is, by definition, not permitted. Silently
// skipping it would make the simulation MORE permissive than the real
// on-chain enforcement — the exact failure a preview exists to prevent.
//
// `simulatePolicy` evaluates every operation independently:
//  - an op whose type has no rule ⇒ denied (`no_matching_rule`),
//  - an op whose rule's conditions all pass ⇒ allowed,
//  - an op whose rule exists but a condition fails ⇒ denied
//    (`condition_failed`),
//  - an empty operation list ⇒ allowed (vacuous).
//
// The whole simulation is denied if ANY operation is denied.

export type ComparisonOperator =
  | "eq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "starts_with"
  | "ends_with";

export interface PolicyCondition {
  /** Operation field to inspect, e.g. "amount", "asset", "to". */
  field: string;
  operator: ComparisonOperator;
  value: unknown;
}

export interface PolicyRule {
  /** Operation type this rule governs, e.g. "payment", "invokeContract". */
  operationType: string;
  conditions: PolicyCondition[];
}

export interface SimulatedOperation {
  type: string;
  /** Field values available to conditions, e.g. { amount: "100", asset: "XLM" }. */
  fields: Record<string, unknown>;
}

export type DenyReason = "no_matching_rule" | "condition_failed" | "missing_field";

export interface SimulationResult {
  allowed: boolean;
  /** First operation that caused denial, when denied. */
  deniedOperation?: { index: number; type: string; reason: DenyReason; detail?: string };
}

function compare(op: ComparisonOperator, actual: unknown, expected: unknown): boolean {
  switch (op) {
    case "eq":
      return actual === expected;
    case "gt":
      return Number(actual) > Number(expected);
    case "gte":
      return Number(actual) >= Number(expected);
    case "lt":
      return Number(actual) < Number(expected);
    case "lte":
      return Number(actual) <= Number(expected);
    case "contains":
      return String(actual).includes(String(expected));
    case "starts_with":
      return String(actual).startsWith(String(expected));
    case "ends_with":
      return String(actual).endsWith(String(expected));
  }
}

function evaluateRule(rule: PolicyRule, op: SimulatedOperation): DenyReason | undefined {
  for (const condition of rule.conditions) {
    if (!(condition.field in op.fields)) {
      return "missing_field";
    }
    if (!compare(condition.operator, op.fields[condition.field], condition.value)) {
      return "condition_failed";
    }
  }
  return undefined;
}

/**
 * Simulate `operations` against `rules`. Deny-by-default: an operation type
 * with no matching rule denies the whole transaction.
 */
export function simulatePolicy(
  rules: readonly PolicyRule[],
  operations: readonly SimulatedOperation[],
): SimulationResult {
  for (let index = 0; index < operations.length; index++) {
    const op = operations[index]!;
    const rule = rules.find((r) => r.operationType === op.type);
    if (!rule) {
      return {
        allowed: false,
        deniedOperation: { index, type: op.type, reason: "no_matching_rule" },
      };
    }
    const reason = evaluateRule(rule, op);
    if (reason) {
      return {
        allowed: false,
        deniedOperation: { index, type: op.type, reason },
      };
    }
  }
  return { allowed: true };
}
