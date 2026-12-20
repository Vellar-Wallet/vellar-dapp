import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  conditionValueError,
  ConditionEditor,
  isNumericValue,
  operatorById,
  valueForOperatorChange,
} from "./condition-editor";

/**
 * #959: changing a condition's comparison operator across type families
 * (numeric -> string or vice versa) while a value entered for the previous
 * operator is still in the field must clear/convert that value or flag it —
 * never silently carry forward a value that is the wrong type.
 */

function renderEditor(initial: { operator: string; value: string }) {
  const onChange = vi.fn();
  render(<ConditionEditor operator={initial.operator} value={initial.value} onChange={onChange} />);
  return onChange;
}

function selectOperator(onChange: ReturnType<typeof vi.fn>, operatorId: string) {
  const select = screen.getByLabelText("Operator");
  fireEvent.change(select, { target: { value: operatorId } });
  return onChange.mock.calls.at(-1)?.[0] as { operator: string; value: string };
}

describe("valueForOperatorChange", () => {
  it("clears a numeric value when switching from a numeric to a string operator", () => {
    const from = operatorById("gt");
    const to = operatorById("contains");
    expect(valueForOperatorChange(from, to, "100")).toBe("");
  });

  it("clears a string value when switching from a string to a numeric operator", () => {
    const from = operatorById("contains");
    const to = operatorById("lt");
    expect(valueForOperatorChange(from, to, "abc")).toBe("");
  });

  it("keeps the value when staying inside one family or switching into eq", () => {
    expect(valueForOperatorChange(operatorById("gt"), operatorById("lte"), "42")).toBe("42");
    expect(valueForOperatorChange(operatorById("contains"), operatorById("eq"), "hello")).toBe(
      "hello",
    );
    expect(valueForOperatorChange(operatorById("eq"), operatorById("contains"), "100")).toBe(
      "100",
    );
  });

  it("from eq, keeps a numeric value for a numeric operator but clears non-numeric", () => {
    expect(valueForOperatorChange(operatorById("eq"), operatorById("gt"), "7")).toBe("7");
    expect(valueForOperatorChange(operatorById("eq"), operatorById("gt"), "abc")).toBe("");
  });
});

describe("conditionValueError", () => {
  it("flags a non-numeric value under a numeric operator", () => {
    expect(conditionValueError("gt", "abc")).toMatch(/numbers/i);
    expect(conditionValueError("contains", "abc")).toBeNull();
    expect(conditionValueError("gt", "12.5")).toBeNull();
    expect(conditionValueError("gt", "")).toMatch(/value/i);
  });

  it("isNumericValue accepts plain and decimal numbers only", () => {
    expect(isNumericValue("42")).toBe(true);
    expect(isNumericValue("-3.14")).toBe(true);
    expect(isNumericValue("1e5")).toBe(false);
    expect(isNumericValue("12abc")).toBe(false);
  });
});

describe("ConditionEditor", () => {
  it("clears the value field when the operator family changes (gt -> contains)", () => {
    const onChange = renderEditor({ operator: "gt", value: "100" });

    const next = selectOperator(onChange, "contains");

    expect(next).toEqual({ operator: "contains", value: "" });
  });

  it("keeps a still-valid value when switching within a family (gt -> lte)", () => {
    const onChange = renderEditor({ operator: "gt", value: "100" });

    const next = selectOperator(onChange, "lte");

    expect(next).toEqual({ operator: "lte", value: "100" });
  });

  it("flags a wrong-typed value instead of silently accepting it", () => {
    renderEditor({ operator: "gt", value: "abc" });
    expect(screen.getByRole("alert").textContent).toMatch(/numbers/i);
  });
});
