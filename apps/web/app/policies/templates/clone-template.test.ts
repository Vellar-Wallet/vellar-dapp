import { describe, expect, it, vi } from "vitest";
import {
  clonePolicyTemplate,
  CloneValidationError,
  type CloneableTemplate,
} from "./clone-template";

const SOURCE: CloneableTemplate = {
  name: "USDC daily cap",
  definition: {
    type: "token_spending_limit",
    token: "CB3K2XQFQJ5G2G6T5WZ2V7WZ2V7WZ2V7WZ2V7WZ2V7WZ2V7WZ2V7WZ2V7",
    dailyLimit: "100",
    nested: { rules: [1, 2, 3] },
  },
  contractReferences: [
    "CB3K2XQFQJ5G2G6T5WZ2V7WZ2V7WZ2V7WZ2V7WZ2V7WZ2V7WZ2V7WZ2V7",
    "CDYLXSYEE7CSPM3JTU52TODQWVUMDUZVFIDPEAVGDCBO7Q4YFKYHHR4W",
  ],
};

function depsWith(existing: string[]) {
  return {
    contractExists: vi.fn(async (id: string) => existing.includes(id)),
  };
}

describe("clonePolicyTemplate (#973)", () => {
  it("clones when every referenced contract exists on the current network", async () => {
    const deps = depsWith(SOURCE.contractReferences);
    const clone = await clonePolicyTemplate(SOURCE, deps);

    expect(clone.name).toBe(SOURCE.name);
    expect(clone.definition).toEqual(SOURCE.definition);
    expect(clone.contractReferences).toEqual(SOURCE.contractReferences);
    expect(deps.contractExists).toHaveBeenCalledTimes(2);
  });

  it("returns an independent deep copy, not shared state", async () => {
    const deps = depsWith(SOURCE.contractReferences);
    const clone = await clonePolicyTemplate(SOURCE, deps);
    (clone.definition as { nested: { rules: number[] } }).nested.rules.push(99);
    expect(
      (SOURCE.definition as { nested: { rules: number[] } }).nested.rules,
    ).toEqual([1, 2, 3]);
  });

  it("rejects up front when a referenced contract is absent on this network", async () => {
    // Mainnet→testnet clone: the bound token doesn't exist here.
    const deps = depsWith([SOURCE.contractReferences[1]!]);
    await expect(clonePolicyTemplate(SOURCE, deps)).rejects.toMatchObject({
      name: "CloneValidationError",
    });
    const error = await clonePolicyTemplate(SOURCE, deps).catch((e) => e);
    expect(error).toBeInstanceOf(CloneValidationError);
    expect(error.missing).toEqual([SOURCE.contractReferences[0]]);
  });

  it("lists every missing reference, not just the first", async () => {
    const deps = depsWith([]);
    await expect(clonePolicyTemplate(SOURCE, deps)).rejects.toMatchObject({
      missing: SOURCE.contractReferences,
    });
  });

  it("a template with no contract references clones without any lookup", async () => {
    const source: CloneableTemplate = {
      name: "Plain limit",
      definition: { type: "spending_limit", dailyLimit: "5" },
      contractReferences: [],
    };
    const deps = depsWith([]);
    const clone = await clonePolicyTemplate(source, deps);
    expect(clone.definition).toEqual(source.definition);
    expect(deps.contractExists).not.toHaveBeenCalled();
  });
});
