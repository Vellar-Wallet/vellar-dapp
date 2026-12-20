// Multi-sig threshold accumulation with full signature verification (#984).
//
// A transaction may require N-of-M signer weight. Signatures arrive over
// time; an early "weight met" check can pass based on signer WEIGHT alone —
// before every contributing signature has been cryptographically verified.
// The failure mode: a transaction whose weight is sufficient but contains
// ONE invalid signature (bad bytes, wrong signer key) getting submitted on
// the strength of the weight check alone.
//
// `MultiSigThreshold` therefore separates the two questions:
//
//  - `weightMet()` — has enough signer weight ACCUMULATED? Cheap, early,
//    may be true while some signatures are still unverified.
//  - `verifyAll()` — cryptographically verify EVERY contributing
//    signature. The transaction is only submittable when weight is met
//    AND every signature verifies; one bad signature fails the whole
//    transaction regardless of how much weight the others carry.
//
// Verification is delegated to the injected `verify` seam (the production
// wiring checks ed25519/secp256r1 against the signer's registered key);
// this module owns the accounting, not the crypto.

export interface SignatureContribution {
  /** Signer identifier (pubkey / key id). */
  signerId: string;
  /** Weight this signer contributes toward the threshold. */
  weight: number;
  /** The raw signature bytes to verify. */
  signature: Uint8Array;
}

export type SignatureVerifier = (
  contribution: SignatureContribution,
  payload: Uint8Array,
) => boolean;

export interface VerificationReport {
  /** True only when weight is met AND every signature verified. */
  ok: boolean;
  weight: number;
  required: number;
  /** Signer ids whose signature failed verification. */
  invalidSigners: string[];
}

export class MultiSigThreshold {
  private readonly contributions: SignatureContribution[] = [];
  private readonly verified = new Map<string, boolean>();

  constructor(
    private readonly requiredWeight: number,
    private readonly verify: SignatureVerifier,
    private readonly payload: Uint8Array,
  ) {}

  /** Accumulated signer weight (each contribution counted once — repeat
   * submissions from the same signerId are ignored, matching the
   * distinct-signer rule). */
  get weight(): number {
    const seen = new Set<string>();
    let total = 0;
    for (const c of this.contributions) {
      if (!seen.has(c.signerId)) {
        seen.add(c.signerId);
        total += c.weight;
      }
    }
    return total;
  }

  /** Cheap early check: enough weight accumulated? Says nothing about
   * whether the signatures are valid — see verifyAll(). */
  weightMet(): boolean {
    return this.weight >= this.requiredWeight;
  }

  addSignature(contribution: SignatureContribution): void {
    this.contributions.push(contribution);
  }

  /**
   * Full verification: run the crypto check on EVERY distinct contributing
   * signature. Returns ok only when weight is met and no signature is
   * invalid. A single bad signature fails the whole transaction.
   */
  verifyAll(): VerificationReport {
    const seen = new Set<string>();
    const invalidSigners: string[] = [];

    for (const c of this.contributions) {
      if (seen.has(c.signerId)) continue;
      seen.add(c.signerId);
      const ok = this.verify(c, this.payload);
      this.verified.set(c.signerId, ok);
      if (!ok) invalidSigners.push(c.signerId);
    }

    const weight = this.weight;
    return {
      ok: weight >= this.requiredWeight && invalidSigners.length === 0,
      weight,
      required: this.requiredWeight,
      invalidSigners,
    };
  }
}
