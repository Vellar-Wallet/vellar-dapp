import { describe, expect, it } from "vitest";
import { diffTemplateDefinitions } from "./template-diff";

// Two versions of the same spending-limit policy, identical except that every
// object's keys appear in a different order — JSON key order is not meaningful
// in a PolicyDefinition, so this must diff as NO change.
const V1 = {
  type: "spending_limit",
  schemaVersion: 1,
  limits: { daily: "100", asset: "XLM", window: "tumbling" },
  recipients: ["GAONE", "GATWO"],
};

const V1_REORDERED = {
  recipients: ["GAONE", "GATWO"],
  limits: { window: "tumbling", asset: "XLM", daily: "100" },
  schemaVersion: 1,
  type: "spending_limit",
};

describe("diffTemplateDefinitions", () => {
  it("reports no differences when two versions differ only in field ordering", () => {
    const diff = diffTemplateDefinitions(V1, V1_REORDERED);
    expect(diff.identical).toBe(true);
    expect(diff.differences).toEqual([]);
  });

  it("reports an identical diff for deeply nested reorderings", () => {
    const a = { outer: { b: { x: 1, y: 2 }, a: [1, 2] } };
    const b = { outer: { a: [1, 2], b: { y: 2, x: 1 } } };
    expect(diffTemplateDefinitions(a, b).identical).toBe(true);
  });

  it("reports the leaf path and values when a field value actually changes", () => {
    const diff = diffTemplateDefinitions(V1, { ...V1, limits: { ...V1.limits, daily: "200" } });
    expect(diff.identical).toBe(false);
    expect(diff.differences).toEqual([
      { path: "limits.daily", before: "100", after: "200" },
    ]);
  });

  it("reports added and removed fields", () => {
    const added = diffTemplateDefinitions(V1, { ...V1, memo: "hi" });
    expect(added.differences).toEqual([{ path: "memo", before: undefined, after: "hi" }]);

    const { type: _t, ...withoutType } = V1;
    const removed = diffTemplateDefinitions(V1, withoutType);
    expect(removed.differences).toEqual([{ path: "type", before: "spending_limit", after: undefined }]);
  });

  it("treats array order as significant (allowlists are ordered input, not maps)", () => {
    const diff = diffTemplateDefinitions(V1, {
      ...V1,
      recipients: ["GATWO", "GAONE"],
    });
    expect(diff.identical).toBe(false);
    expect(diff.differences).toEqual([
      { path: "recipients[0]", before: "GAONE", after: "GATWO" },
      { path: "recipients[1]", before: "GATWO", after: "GAONE" },
    ]);
  });

  it("reports length changes in arrays", () => {
    const diff = diffTemplateDefinitions(V1, { ...V1, recipients: ["GAONE"] });
    expect(diff.differences).toEqual([
      { path: "recipients[1]", before: "GATWO", after: undefined },
    ]);
  });
});
