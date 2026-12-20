import { describe, expect, it } from "vitest";
import { narrowGrantCapabilities } from "./capability-narrowing";

describe("narrowGrantCapabilities (#982)", () => {
  it("narrows to a proper subset of the current capabilities", () => {
    const result = narrowGrantCapabilities(
      ["read:balance", "write:payment", "sign:tx"],
      ["read:balance"],
    );
    expect(result).toEqual({ status: "narrowed", capabilities: ["read:balance"] });
  });

  it("keeps the full set when the request matches current capabilities", () => {
    const result = narrowGrantCapabilities(
      ["a", "b"],
      ["a", "b"],
    );
    expect(result).toEqual({ status: "narrowed", capabilities: ["a", "b"] });
  });

  it("drops requested capabilities the grant does not hold (no expansion)", () => {
    // "admin:all" was never granted — narrowing must not mint it.
    const result = narrowGrantCapabilities(
      ["read:balance", "write:payment"],
      ["read:balance", "admin:all"],
    );
    expect(result).toEqual({ status: "narrowed", capabilities: ["read:balance"] });
  });

  it("reports no_overlap for a completely disjoint request — a new grant, not a narrowing", () => {
    const result = narrowGrantCapabilities(
      ["read:balance", "write:payment"],
      ["delete:account", "admin:all"],
    );
    expect(result.status).toBe("no_overlap");
    expect(result).toMatchObject({
      requested: ["delete:account", "admin:all"],
      current: ["read:balance", "write:payment"],
    });
  });

  it("reports no_overlap for an empty request", () => {
    expect(narrowGrantCapabilities(["a"], []).status).toBe("no_overlap");
  });

  it("dedupes requested capabilities and preserves request order", () => {
    const result = narrowGrantCapabilities(
      ["a", "b", "c"],
      ["c", "a", "c", "a"],
    );
    expect(result).toEqual({ status: "narrowed", capabilities: ["c", "a"] });
  });
});
