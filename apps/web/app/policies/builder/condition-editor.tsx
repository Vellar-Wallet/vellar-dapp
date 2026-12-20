"use client";

import { useId } from "react";

// Policy condition editor (#959).
//
// A condition pairs a comparison operator with a value. Operators come in
// families — numeric (gt/gte/lt/lte), string (contains/starts_with/
// ends_with), and eq which accepts either. Switching an operator across
// families while a value entered for the OLD family is still in the field
// must not silently carry that value forward: "100" means something
// different to `gt` than to `contains`, and a numeric literal under a string
// operator (or vice versa) is exactly the wrong-type carry-forward this
// editor exists to prevent. The rule:
//
//   - switching INTO `eq` (family "any") keeps the value — it is valid for
//     both interpretations;
//   - switching FROM `eq`, the value is kept only when it still satisfies
//     the new family's shape (a non-numeric value can't feed a numeric op);
//   - switching between numeric and string families clears the value, so the
//     user re-enters it in the type the new operator expects.
//
// `conditionValueError` additionally flags a value that doesn't match the
// operator's family, so a hand-edited or restored condition can't smuggle a
// wrong-typed value past the editor either.

export type ComparisonFamily = "number" | "string" | "any";

export interface ComparisonOperator {
  id: string;
  label: string;
  family: ComparisonFamily;
}

export const COMPARISON_OPERATORS: readonly ComparisonOperator[] = [
  { id: "eq", label: "equals", family: "any" },
  { id: "gt", label: "greater than", family: "number" },
  { id: "gte", label: "greater than or equal", family: "number" },
  { id: "lt", label: "less than", family: "number" },
  { id: "lte", label: "less than or equal", family: "number" },
  { id: "contains", label: "contains", family: "string" },
  { id: "starts_with", label: "starts with", family: "string" },
  { id: "ends_with", label: "ends with", family: "string" },
];

export function operatorById(id: string): ComparisonOperator {
  return COMPARISON_OPERATORS.find((op) => op.id === id) ?? COMPARISON_OPERATORS[0]!;
}

const NUMERIC_VALUE = /^-?\d+(\.\d+)?$/;

export function isNumericValue(value: string): boolean {
  return NUMERIC_VALUE.test(value.trim());
}

/**
 * The value to keep when `operator` changes from `from` to `to`. Returns ""
 * when the old value cannot satisfy the new operator's family:
 *
 *  - same family, or switching INTO `eq` ("any"): keep — still valid;
 *  - switching FROM `eq`: the value had no committed type, so it survives
 *    unless the new family is numeric and the value isn't a number;
 *  - number <-> string: clear — the old value is the wrong type.
 */
export function valueForOperatorChange(
  from: ComparisonOperator,
  to: ComparisonOperator,
  currentValue: string,
): string {
  if (to.family === "any" || from.family === to.family) return currentValue;
  if (from.family === "any") {
    return to.family === "number" && !isNumericValue(currentValue) ? "" : currentValue;
  }
  return "";
}

/**
 * Validation message for a condition value under its operator, or null when
 * valid. Numeric-family operators require a numeric literal; every operator
 * requires a non-empty value.
 */
export function conditionValueError(operatorId: string, value: string): string | null {
  const op = operatorById(operatorId);
  if (value.trim() === "") return "Enter a value.";
  if (op.family === "number" && !isNumericValue(value)) {
    return "This operator compares numbers — enter a numeric value.";
  }
  return null;
}

export function ConditionEditor({
  operator,
  value,
  onChange,
  disabled,
}: {
  operator: string;
  value: string;
  onChange: (next: { operator: string; value: string }) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const current = operatorById(operator);
  const error = conditionValueError(operator, value);

  function handleOperatorChange(nextId: string) {
    const next = operatorById(nextId);
    const kept = valueForOperatorChange(current, next, value);
    onChange({ operator: next.id, value: kept });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <label htmlFor={`${id}-operator`} className="text-xs text-[var(--lp-ink-faint,#888)]">
          Operator
        </label>
        <select
          id={`${id}-operator`}
          value={current.id}
          disabled={disabled}
          onChange={(e) => handleOperatorChange(e.target.value)}
          className="rounded-md border border-black/15 px-2 py-1 text-sm"
        >
          {COMPARISON_OPERATORS.map((op) => (
            <option key={op.id} value={op.id}>
              {op.label}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-value`} className="text-xs text-[var(--lp-ink-faint,#888)]">
          Value
        </label>
        <input
          id={`${id}-value`}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange({ operator: current.id, value: e.target.value })}
          className="w-40 rounded-md border border-black/15 px-2 py-1 text-sm"
        />
      </div>
      {error && (
        <p className="text-xs text-red-600" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
