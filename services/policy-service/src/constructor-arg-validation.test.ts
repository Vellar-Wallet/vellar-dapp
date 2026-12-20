import { describe, expect, it } from "vitest";
import {
  constructorArgSizeBytes,
  ConstructorArgValidationError,
  SOROBAN_CONTRACT_DATA_ENTRY_MAX_BYTES,
  validateConstructorArgs,
} from "./constructor-arg-validation";

// Constructor args that exceed Soroban's per-entry size cap (65,536 bytes)
// must be rejected at validation time — before a deploy transaction is built
// that could only fail on-chain with a less actionable error.

function bigStringArg(bytes: number): Record<string, unknown> {
  // A nested struct whose serialized form exceeds the cap: deeply nested
  // objects still measure by total serialized size.
  const leaf = "x".repeat(bytes);
  return { rules: { maxSingleTransfer: [{ token: "XLM", amountBaseUnits: leaf }] } };
}

describe("validateConstructorArgs", () => {
  it("accepts constructor args comfortably under the entry cap", () => {
    expect(() =>
      validateConstructorArgs({
        dailyLimitStroops: "1000000",
        windowSeconds: 86400,
        rules: { maxSingleTransfer: [{ token: "XLM", amountBaseUnits: "100" }], allowedTokens: null },
      }),
    ).not.toThrow();
  });

  it("rejects a deeply nested arg whose serialized size exceeds the 64 KiB entry cap", () => {
    // ~70 KiB of nested content — well over SOROBAN_CONTRACT_DATA_ENTRY_MAX_BYTES.
    const args = bigStringArg(70 * 1024);
    expect(constructorArgSizeBytes(args.rules)).toBeGreaterThan(
      SOROBAN_CONTRACT_DATA_ENTRY_MAX_BYTES,
    );

    let thrown: unknown;
    try {
      validateConstructorArgs(args);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ConstructorArgValidationError);
    expect(thrown).toMatchObject({ code: "constructor_arg_too_large" });
    expect((thrown as Error).message).toContain('"rules"');
    expect((thrown as Error).message).toContain(String(SOROBAN_CONTRACT_DATA_ENTRY_MAX_BYTES));
  });

  it("checks each top-level arg independently — one oversized arg fails even when others are small", () => {
    const args = {
      small: "ok",
      huge: { blob: "y".repeat(SOROBAN_CONTRACT_DATA_ENTRY_MAX_BYTES) },
    };
    expect(() => validateConstructorArgs(args)).toThrow(ConstructorArgValidationError);
  });

  it("honors a custom maxBytes bound", () => {
    expect(() =>
      validateConstructorArgs({ blob: "x".repeat(100) }, { maxBytes: 50 }),
    ).toThrow(ConstructorArgValidationError);
    expect(() =>
      validateConstructorArgs({ blob: "x".repeat(40) }, { maxBytes: 50 }),
    ).not.toThrow();
  });

  it("rejects unserializable args (cycles, BigInt) with a distinct code", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => validateConstructorArgs({ cyclic })).toThrow(ConstructorArgValidationError);
    expect(() => validateConstructorArgs({ cyclic })).toThrow(
      /cannot be serialized/,
    );
    expect(() => validateConstructorArgs({ big: 10n })).toThrow(
      /cannot be serialized/,
    );
  });

  it("measures size independent of object key order", () => {
    const a = { x: 1, y: { p: 2, q: 3 } };
    const b = { y: { q: 3, p: 2 }, x: 1 };
    expect(constructorArgSizeBytes(a)).toBe(constructorArgSizeBytes(b));
  });
});
