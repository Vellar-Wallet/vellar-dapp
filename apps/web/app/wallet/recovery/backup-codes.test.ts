import { describe, expect, it } from "vitest";
import { BackupCodeStore } from "./backup-codes";

describe("BackupCodeStore (#989)", () => {
  it("codes are single-use within a generation", () => {
    const store = new BackupCodeStore(["AAAA-1111", "BBBB-2222"]);
    expect(store.consume("AAAA-1111")).toBe(true);
    expect(store.consume("AAAA-1111")).toBe(false); // already consumed
    expect(store.isUsable("BBBB-2222")).toBe(true);
    expect(store.isUsable("CCCC-3333")).toBe(false); // never issued
  });

  it("regenerating with partially-consumed old set invalidates ALL old codes", () => {
    const store = new BackupCodeStore(["OLD-1", "OLD-2", "OLD-3"]);

    // Partially consume the old set — OLD-1 used, OLD-2/OLD-3 still valid.
    expect(store.consume("OLD-1")).toBe(true);
    expect(store.isUsable("OLD-2")).toBe(true);
    expect(store.isUsable("OLD-3")).toBe(true);

    const genBefore = store.currentGeneration;
    store.regenerate(["NEW-1", "NEW-2"]);
    expect(store.currentGeneration).toBe(genBefore + 1);

    // The previously-valid-but-UNUSED old codes can no longer recover.
    expect(store.consume("OLD-2")).toBe(false);
    expect(store.consume("OLD-3")).toBe(false);
    expect(store.isUsable("OLD-2")).toBe(false);
    // The already-consumed old code is dead too.
    expect(store.consume("OLD-1")).toBe(false);

    // New set works normally.
    expect(store.consume("NEW-1")).toBe(true);
    expect(store.consume("NEW-2")).toBe(true);
    expect(store.isUsable("NEW-1")).toBe(false); // consumed
  });

  it("consumed tracking resets cleanly for the new generation", () => {
    const store = new BackupCodeStore(["A"]);
    store.consume("A");
    store.regenerate(["A"]); // same code text, new generation
    // Same string, but it belongs to the NEW set — usable again.
    expect(store.isUsable("A")).toBe(true);
    expect(store.consume("A")).toBe(true);
  });
});
