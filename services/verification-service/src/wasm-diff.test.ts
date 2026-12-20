import { describe, expect, it } from "vitest";
import { diffWasm, WasmDiffError } from "./wasm-diff";

// WASM diff must recognize binaries that differ ONLY inside an inert custom
// section (e.g. an embedded build timestamp) as an effective match — while
// any difference in executable sections or non-declared custom sections is a
// real mismatch. Byte-for-byte identity remains the default.

const MAGIC = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];

/** Unsigned LEB128 for small section sizes/names (all test values < 128). */
function leb(n: number): number[] {
  const out: number[] = [];
  let v = n;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    out.push(b);
  } while (v !== 0);
  return out;
}

function section(id: number, payload: number[]): number[] {
  return [id, ...leb(payload.length), ...payload];
}

function customSection(name: string, content: number[]): number[] {
  const nameBytes = [...name].map((c) => c.charCodeAt(0));
  return section(0, [...leb(nameBytes.length), ...nameBytes, ...content]);
}

function wasm(...sections: number[][]): Uint8Array {
  return new Uint8Array([...MAGIC, ...sections.flat()]);
}

// A minimal but structurally valid module: a type section, a code section,
// and two custom sections — one inert-looking ("build_timestamp"), one that
// must always be compared ("contractspecv0").
function baseModule(timestampByte: number): Uint8Array {
  return wasm(
    section(1, [0x60, 0x00, 0x00]), // type section
    section(10, [0x01, 0x02, 0x03]), // code section
    customSection("contractspecv0", [0xaa, 0xbb]),
    customSection("build_timestamp", [timestampByte]),
  );
}

describe("diffWasm", () => {
  it("matches byte-identical binaries", () => {
    const a = baseModule(1);
    const b = baseModule(1);
    expect(diffWasm(a, b)).toEqual({ match: true, differences: [] });
  });

  it("matches binaries differing only inside a declared inert custom section", () => {
    // Same bytes everywhere except the build_timestamp custom section —
    // inert metadata that cannot affect execution.
    const a = baseModule(0x01);
    const b = baseModule(0xfe);
    const diff = diffWasm(a, b, { inertCustomSections: ["build_timestamp"] });
    expect(diff).toEqual({ match: true, differences: [] });
  });

  it("reports a mismatch for the same difference when the section is NOT declared inert", () => {
    const diff = diffWasm(baseModule(0x01), baseModule(0xfe));
    expect(diff.match).toBe(false);
    expect(diff.differences).toEqual(['custom section "build_timestamp" differs']);
  });

  it("still mismatches on differences in executable sections even with inert sections declared", () => {
    const a = wasm(
      section(1, [0x60, 0x00, 0x00]),
      section(10, [0x01, 0x02, 0x03]),
      customSection("build_timestamp", [0x01]),
    );
    const b = wasm(
      section(1, [0x60, 0x00, 0x00]),
      section(10, [0x01, 0x02, 0x04]), // one byte changed in the CODE section
      customSection("build_timestamp", [0x01]),
    );
    const diff = diffWasm(a, b, { inertCustomSections: ["build_timestamp"] });
    expect(diff.match).toBe(false);
    expect(diff.differences).toEqual(["section id 10 differs"]);
  });

  it("still mismatches on differences in a custom section that carries semantics (contractspecv0)", () => {
    const a = baseModule(0x01);
    const b = wasm(
      section(1, [0x60, 0x00, 0x00]),
      section(10, [0x01, 0x02, 0x03]),
      customSection("contractspecv0", [0xaa, 0xcc]), // ABI changed!
      customSection("build_timestamp", [0x01]),
    );
    const diff = diffWasm(a, b, { inertCustomSections: ["build_timestamp"] });
    expect(diff.match).toBe(false);
    expect(diff.differences).toEqual(['custom section "contractspecv0" differs']);
  });

  it("mismatches when a custom section is present in only one binary — presence is always significant", () => {
    const withStamp = wasm(
      section(1, [0x60, 0x00, 0x00]),
      customSection("build_timestamp", [0x01]),
    );
    const without = wasm(section(1, [0x60, 0x00, 0x00]));
    const diff = diffWasm(withStamp, without, { inertCustomSections: ["build_timestamp"] });
    expect(diff.match).toBe(false);
    expect(diff.differences).toEqual(['custom section "build_timestamp" present only in submitted wasm']);
  });

  it("mismatches when section order differs", () => {
    const a = wasm(customSection("one", [1]), customSection("two", [2]));
    const b = wasm(customSection("two", [2]), customSection("one", [1]));
    const diff = diffWasm(a, b, { inertCustomSections: ["one", "two"] });
    expect(diff.match).toBe(false);
  });

  it("throws WasmDiffError on malformed input rather than reporting a match", () => {
    expect(() => diffWasm(new Uint8Array([1, 2, 3]), baseModule(1))).toThrow(WasmDiffError);
    // Truncated section: declared size exceeds the module.
    const truncated = new Uint8Array([...MAGIC, 1, 0x7f, 0x01]);
    expect(() => diffWasm(truncated, baseModule(1))).toThrow(WasmDiffError);
  });
});
