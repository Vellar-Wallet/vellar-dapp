import { describe, expect, it } from "vitest";
import { normalizeWasmHash, walletVersionStatus } from "./wallet-upgrade";

// The wasm-hash comparison behind the upgrade-available indicator. The
// version hooks in wallet-version.ts delegate to walletVersionStatus (in
// wallet-upgrade.ts), so that is where case handling is pinned (#908).

const HASH = "0123456789abcdef".repeat(4);

describe("wasm hash comparison is case-insensitive (#908)", () => {
  it("reports current when the hashes differ only in case", () => {
    const status = walletVersionStatus(HASH.toUpperCase(), HASH);
    expect(status.state).toBe("current");
  });

  it("is symmetric: lowercase on-chain vs uppercase pinned is also current", () => {
    expect(walletVersionStatus(HASH, HASH.toUpperCase()).state).toBe("current");
  });

  it("handles mixed-case hashes", () => {
    const mixed = HASH.split("")
      .map((c, i) => (i % 2 ? c.toUpperCase() : c))
      .join("");
    expect(walletVersionStatus(mixed, HASH).state).toBe("current");
  });

  it("returns both hashes normalised to lowercase", () => {
    const status = walletVersionStatus(HASH.toUpperCase(), HASH);
    expect(status.currentHash).toBe(HASH);
    expect(status.targetHash).toBe(HASH);
  });

  it("ignores a 0x prefix and surrounding whitespace when comparing", () => {
    expect(walletVersionStatus(`0x${HASH.toUpperCase()}`, HASH).state).toBe("current");
    expect(walletVersionStatus(`  ${HASH}\n`, HASH).state).toBe("current");
  });

  it("still reports an upgrade when the hashes genuinely differ, whatever the case", () => {
    const other = "f".repeat(64);
    expect(walletVersionStatus(other.toUpperCase(), HASH).state).toBe("upgrade-available");
    expect(walletVersionStatus(other, HASH.toUpperCase()).state).toBe("upgrade-available");
  });

  it("does not match hashes that differ by a single character", () => {
    const off = `${HASH.slice(0, 63)}0`;
    expect(walletVersionStatus(off, HASH).state).toBe("upgrade-available");
  });

  it("rejects malformed hashes instead of guessing", () => {
    expect(() => walletVersionStatus("abc", HASH)).toThrow(/valid wasm hash/);
    expect(() => normalizeWasmHash("g".repeat(64))).toThrow(/valid wasm hash/);
    expect(() => normalizeWasmHash("")).toThrow(/valid wasm hash/);
  });
});
