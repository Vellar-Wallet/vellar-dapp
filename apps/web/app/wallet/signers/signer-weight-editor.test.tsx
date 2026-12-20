import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  analyzeWeightConfiguration,
  SignerWeightEditor,
  type SignerWeight,
} from "./signer-weight-editor";

const THRESHOLDS = { low: 2, medium: 5, high: 10 };

describe("analyzeWeightConfiguration (#998)", () => {
  it("reports no warnings when total weight reaches the high threshold", () => {
    const result = analyzeWeightConfiguration(
      [
        { signerId: "a", label: "A", weight: 6 },
        { signerId: "b", label: "B", weight: 4 },
      ],
      THRESHOLDS,
    );
    expect(result.totalWeight).toBe(10);
    expect(result.achievable).toEqual(["low", "medium", "high"]);
    expect(result.warnings).toEqual([]);
  });

  it("warns when total drops below low — nothing is authorizable", () => {
    // The issue's case: an edit leaves total weight under the low
    // threshold — every operation class becomes impossible.
    const result = analyzeWeightConfiguration(
      [
        { signerId: "a", label: "A", weight: 1 },
        { signerId: "b", label: "B", weight: 0 }, // user zeroed this signer
      ],
      THRESHOLDS,
    );
    expect(result.totalWeight).toBe(1);
    expect(result.achievable).toEqual([]);
    expect(result.unreachable).toEqual(["low", "medium", "high"]);
    expect(result.warnings[0]).toMatch(/below the LOW threshold/i);
  });

  it("warns for the partially-unreachable band (below medium, above low)", () => {
    const result = analyzeWeightConfiguration(
      [
        { signerId: "a", label: "A", weight: 3 },
        { signerId: "b", label: "B", weight: 1 },
      ],
      THRESHOLDS,
    );
    expect(result.totalWeight).toBe(4);
    expect(result.achievable).toEqual(["low"]);
    expect(result.warnings[0]).toMatch(/MEDIUM, HIGH operations will be impossible/i);
  });
});

describe("SignerWeightEditor", () => {
  it("surfaces the warning once total weight drops into an unreachable band", () => {
    const signers: SignerWeight[] = [
      { signerId: "a", label: "Alice key", weight: 6 },
      { signerId: "b", label: "Bob key", weight: 4 },
    ];
    const onChange = vi.fn();
    const { rerender } = render(
      <SignerWeightEditor signers={signers} thresholds={THRESHOLDS} onChange={onChange} />,
    );

    // No warning at total 10 (high reachable).
    expect(screen.queryByRole("alert")).toBeNull();

    // Parent applies an edit zeroing Bob → total 6: low+medium reachable,
    // high unreachable → warning appears.
    rerender(
      <SignerWeightEditor
        signers={[signers[0]!, { ...signers[1]!, weight: 0 }]}
        thresholds={THRESHOLDS}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("alert").textContent).toMatch(/HIGH operations will be impossible/i);
  });

  it("calls onChange with the new weight", () => {
    const onChange = vi.fn();
    render(
      <SignerWeightEditor
        signers={[{ signerId: "a", label: "Alice", weight: 5 }]}
        thresholds={THRESHOLDS}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByLabelText("Alice"), { target: { value: "3" } });
    expect(onChange).toHaveBeenCalledWith("a", 3);
  });
});
