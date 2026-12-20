"use client";

// Backup recovery codes with generation-scoped validity (#989).
//
// Users can regenerate their backup-code set. The invariant regeneration
// must preserve: the PREVIOUS set is fully invalidated — consumed AND
// unconsumed codes alike — the moment a new set is issued. Otherwise an
// old, previously-valid-but-unused code could still redeem a recovery
// after the user thought they had rotated to a fresh set.
//
// `BackupCodeStore` models this with a generation counter: `consume`
// records usage against the CURRENT generation only, and `regenerate`
// bumps the generation and replaces the code set AND the consumed set —
// so every code from every prior generation is unusable forever.
//
// Codes are compared as opaque strings (the caller hashes them before
// storage in production); this module owns validity, not secrecy.

export class BackupCodeStore {
  private generation = 0;
  private codes = new Set<string>();
  private consumed = new Set<string>();

  constructor(initialCodes: readonly string[]) {
    for (const code of initialCodes) this.codes.add(code);
  }

  /** Monotonic generation — bumps on every regeneration. */
  get currentGeneration(): number {
    return this.generation;
  }

  /** Issue a brand-new set: every prior code (used or unused) dies here. */
  regenerate(newCodes: readonly string[]): void {
    this.generation += 1;
    this.codes = new Set(newCodes);
    this.consumed = new Set();
  }

  /**
   * True when `code` belongs to the CURRENT generation and has not been
   * consumed. Codes from older generations are always false.
   */
  isUsable(code: string): boolean {
    return this.codes.has(code) && !this.consumed.has(code);
  }

  /**
   * Attempt recovery with `code`. Returns true exactly once per code per
   * generation; a second attempt with the same code fails (single-use).
   */
  consume(code: string): boolean {
    if (!this.isUsable(code)) return false;
    this.consumed.add(code);
    return true;
  }
}

/** Presentational card: shows the current codes and a regenerate action. */
export function BackupCodesCard({
  codes,
  usedCount,
  onRegenerate,
}: {
  codes: readonly string[];
  usedCount: number;
  onRegenerate: () => void;
}) {
  return (
    <section className="rounded-xl border p-5">
      <h2 className="text-lg font-semibold">Backup recovery codes</h2>
      <p className="mt-1 text-sm opacity-70">
        {codes.length - usedCount} of {codes.length} codes unused.
      </p>
      <ul className="mt-3 grid grid-cols-2 gap-1 font-mono text-xs">
        {codes.map((code) => (
          <li key={code} className="rounded bg-black/5 px-2 py-1">
            {code}
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={onRegenerate}
        className="mt-4 rounded-lg border px-3 py-2 text-sm"
      >
        Regenerate codes
      </button>
    </section>
  );
}
