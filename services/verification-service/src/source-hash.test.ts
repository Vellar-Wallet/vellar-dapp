import { describe, expect, it } from "vitest";
import { hashSource, stripUtf8Bom } from "./source-hash";

const SOURCE = 'fn main() { println!("hello"); }\n';
const BOM = "\uFEFF";
const BOM_SOURCE = `${BOM}${SOURCE}`;

describe("hashSource", () => {
  it("produces a stable lowercase hex sha256 for plain source", () => {
    const hash = hashSource(SOURCE);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSource(SOURCE)).toBe(hash);
  });

  it("hashes source with a leading UTF-8 BOM identically to the same source without one", () => {
    // A BOM is an encoding artifact every compiler ignores — a resubmission
    // that gained/lost one must not be flagged as a different source.
    expect(hashSource(BOM_SOURCE)).toBe(hashSource(SOURCE));
  });

  it("normalizes a BOM supplied as raw bytes (EF BB BF) the same way", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from(SOURCE, "utf8")]);
    expect(hashSource(bytes)).toBe(hashSource(SOURCE));
  });

  it("still distinguishes genuinely different source", () => {
    expect(hashSource(`${SOURCE}// changed\n`)).not.toBe(hashSource(SOURCE));
    expect(hashSource("")).not.toBe(hashSource(SOURCE));
  });

  it("does NOT strip a BOM that is not at the start of the file", () => {
    // Only a leading BOM is an encoding artifact; one embedded in content is
    // significant and must still affect the hash.
    const embedded = `// note\n${BOM}${SOURCE}`;
    expect(hashSource(embedded)).not.toBe(hashSource(`// note\n${SOURCE}`));
    expect(hashSource(embedded)).not.toBe(hashSource(SOURCE));
  });

  it("strips only ONE leading BOM — a doubled BOM still differs from a single one", () => {
    expect(hashSource(`${BOM}${BOM_SOURCE}`)).not.toBe(hashSource(BOM_SOURCE));
    expect(hashSource(`${BOM}${BOM_SOURCE}`)).not.toBe(hashSource(SOURCE));
  });
});

describe("stripUtf8Bom", () => {
  it("removes a single leading BOM and leaves everything else untouched", () => {
    expect(stripUtf8Bom(BOM_SOURCE)).toBe(SOURCE);
    expect(stripUtf8Bom(SOURCE)).toBe(SOURCE);
    expect(stripUtf8Bom("")).toBe("");
  });
});
