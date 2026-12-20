import { describe, expect, it, vi } from "vitest";
import { MultiSigThreshold, type SignatureContribution } from "./multi-sig-threshold";

const PAYLOAD = new Uint8Array([1, 2, 3]);

function sig(signerId: string, weight = 1): SignatureContribution {
  return { signerId, weight, signature: new Uint8Array([signerId.length]) };
}

/** Verifier that accepts signatures whose first byte encodes the signer —
 * lets a test mark one contribution "bad". */
function verifierFor(validIds: string[]) {
  return vi.fn((c: SignatureContribution) => validIds.includes(c.signerId));
}

describe("MultiSigThreshold (#984)", () => {
  it("weight alone can look sufficient before verification", () => {
    const t = new MultiSigThreshold(2, verifierFor(["a", "b"]), PAYLOAD);
    t.addSignature(sig("a"));
    t.addSignature(sig("b"));
    // Weight check passes early — it knows nothing about signature validity.
    expect(t.weightMet()).toBe(true);
  });

  it("fails overall verification when one contributing signature is invalid", () => {
    // 2-of-3: a and b carry enough weight, but b's signature bytes are bad.
    const t = new MultiSigThreshold(2, verifierFor(["a", "c"]), PAYLOAD);
    t.addSignature(sig("a"));
    t.addSignature(sig("b")); // weight 1 — but signature invalid

    expect(t.weightMet()).toBe(true); // weight says go…
    const report = t.verifyAll();
    // …but full verification must fail the whole transaction.
    expect(report.ok).toBe(false);
    expect(report.invalidSigners).toEqual(["b"]);
  });

  it("passes only when weight is met AND every signature verifies", () => {
    const t = new MultiSigThreshold(2, verifierFor(["a", "b", "c"]), PAYLOAD);
    t.addSignature(sig("a"));
    t.addSignature(sig("b"));
    const report = t.verifyAll();
    expect(report.ok).toBe(true);
    expect(report.weight).toBe(2);
    expect(report.invalidSigners).toEqual([]);
  });

  it("insufficient weight fails even with all-valid signatures", () => {
    const t = new MultiSigThreshold(3, verifierFor(["a"]), PAYLOAD);
    t.addSignature(sig("a"));
    const report = t.verifyAll();
    expect(report.ok).toBe(false);
    expect(report.weight).toBe(1);
  });

  it("counts each signer once even if they submit twice", () => {
    const t = new MultiSigThreshold(2, verifierFor(["a", "b"]), PAYLOAD);
    t.addSignature(sig("a"));
    t.addSignature(sig("a")); // replay — must not double-count weight
    t.addSignature(sig("b"));
    expect(t.weight).toBe(2);
    expect(t.verifyAll().ok).toBe(true);
  });

  it("weighted signers contribute their weight, not a flat count", () => {
    const t = new MultiSigThreshold(5, verifierFor(["whale"]), PAYLOAD);
    t.addSignature({ ...sig("whale"), weight: 5 });
    expect(t.verifyAll().ok).toBe(true);
  });
});
