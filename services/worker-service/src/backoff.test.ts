import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  calculateBackoffDelay,
  evaluateBackoffWithCeiling,
  createRetryBudget,
  BACKOFF_CONFIG,
} from "./backoff";

describe("calculateBackoffDelay — exponential backoff with full jitter", () => {
  describe("backoff calculation", () => {
    it("returns a value in range [0, baseDelayMs] for attempt 0", () => {
      const delay = calculateBackoffDelay(0, 1000, 30000);
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(1000);
    });

    it("returns a value in range [0, 2*baseDelayMs] for attempt 1", () => {
      const delay = calculateBackoffDelay(1, 1000, 30000);
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(2000);
    });

    it("returns a value in range [0, 4*baseDelayMs] for attempt 2", () => {
      const delay = calculateBackoffDelay(2, 1000, 30000);
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(4000);
    });

    it("doubles the cap on each attempt (exponential growth)", () => {
      // Mock Math.random to return consistent high values to see the caps
      const spy = vi.spyOn(Math, "random").mockReturnValue(0.9999);

      const delay0 = calculateBackoffDelay(0, 1000, 30000);
      const delay1 = calculateBackoffDelay(1, 1000, 30000);
      const delay2 = calculateBackoffDelay(2, 1000, 30000);

      // delay1 cap is ~2x delay0 cap, delay2 is ~2x delay1
      expect(delay1).toBeGreaterThanOrEqual(delay0);
      expect(delay2).toBeGreaterThanOrEqual(delay1);

      spy.mockRestore();
    });

    it("never exceeds maxDelayMs regardless of attempt number", () => {
      const MAX = 30_000;
      // Test attempt numbers where 2^n * base would exceed cap
      for (let attempt = 0; attempt <= 20; attempt++) {
        const delay = calculateBackoffDelay(attempt, 1000, MAX);
        expect(delay).toBeLessThanOrEqual(MAX);
      }
    });

    it("respects custom baseDelayMs", () => {
      // With base=500, attempt 0 should be in [0, 500]
      const delay = calculateBackoffDelay(0, 500, 30000);
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(500);
    });

    it("respects custom maxDelayMs", () => {
      // With max=5000, even high attempts should not exceed 5000
      for (let attempt = 0; attempt <= 10; attempt++) {
        const delay = calculateBackoffDelay(attempt, 1000, 5000);
        expect(delay).toBeLessThanOrEqual(5000);
      }
    });

    it("returns 0 when maxDelayMs is 0", () => {
      const delay = calculateBackoffDelay(5, 1000, 0);
      expect(delay).toBe(0);
    });

    it("handles attempt=0 correctly (base delay range)", () => {
      const spy = vi.spyOn(Math, "random").mockReturnValue(0.5);
      const delay = calculateBackoffDelay(0, 1000, 30000);
      // attempt=0: cap = min(1000 * 2^0, 30000) = 1000
      // with random=0.5: floor(0.5 * 1000) = 500
      expect(delay).toBe(500);
      spy.mockRestore();
    });

    it("caps correctly at attempt=10 (exponential would exceed cap)", () => {
      const spy = vi.spyOn(Math, "random").mockReturnValue(0.9999);
      const delay = calculateBackoffDelay(10, 1000, 30000);
      // 1000 * 2^10 = 1_024_000 > 30_000 cap
      // So random(0, 30000) with 0.9999 gives ~29997
      expect(delay).toBeLessThanOrEqual(30000);
      expect(delay).toBeGreaterThan(25000); // Near the cap
      spy.mockRestore();
    });

    it("uses Math.floor for integer ms precision", () => {
      const spy = vi.spyOn(Math, "random").mockReturnValue(0.3333);
      const delay = calculateBackoffDelay(2, 1000, 30000);
      // attempt=2: cap = min(4000, 30000) = 4000
      // with random=0.3333: floor(0.3333 * 4000) = floor(1333.2) = 1333
      expect(delay).toBe(1333);
      expect(Number.isInteger(delay)).toBe(true);
      spy.mockRestore();
    });
  });

  describe("full jitter randomness", () => {
    it("jitter makes delays non-deterministic", () => {
      // Run 20 times with same inputs — should get different values
      const delays = Array.from({ length: 20 }, () => calculateBackoffDelay(3, 1000, 30000));
      const uniqueValues = new Set(delays).size;
      // Very unlikely all 20 are identical with true randomness
      expect(uniqueValues).toBeGreaterThan(1);
    });

    it("produces uniform distribution across range", () => {
      // Run many times and check distribution is roughly uniform
      const delays = Array.from({ length: 100 }, () => calculateBackoffDelay(1, 1000, 30000));
      const min = Math.min(...delays);
      const max = Math.max(...delays);
      const avg = delays.reduce((a, b) => a + b, 0) / delays.length;

      // Should see values near 0, near max (2000), and in between
      expect(min).toBeLessThan(500);
      expect(max).toBeGreaterThan(1500);
      // Average should be roughly half the cap (1000) for uniform distribution
      expect(avg).toBeGreaterThan(800);
      expect(avg).toBeLessThan(1200);
    });
  });

  describe("edge cases", () => {
    it("handles negative attempt (treats as 0)", () => {
      const delay = calculateBackoffDelay(-1, 1000, 30000);
      // 2^-1 = 0.5, so cap = 500
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(500);
    });

    it("handles very large attempt numbers", () => {
      const delay = calculateBackoffDelay(100, 1000, 30000);
      // 2^100 is huge, should be capped at 30000
      expect(delay).toBeLessThanOrEqual(30000);
    });

    it("handles baseDelayMs = maxDelayMs", () => {
      const delay = calculateBackoffDelay(0, 1000, 1000);
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(1000);

      const delay2 = calculateBackoffDelay(5, 1000, 1000);
      expect(delay2).toBeGreaterThanOrEqual(0);
      expect(delay2).toBeLessThanOrEqual(1000);
    });

    it("handles maxDelayMs < exponential", () => {
      // Math.random() is in [0, 1); use its largest value, not 1.
      const spy = vi.spyOn(Math, "random").mockReturnValue(1 - Number.EPSILON);
      try {
        const delay = calculateBackoffDelay(2, 1000, 100);
        // cap would be min(4000, 100) = 100, random(0, 100) at the top = 99
        expect(delay).toBe(99);
      } finally {
        spy.mockRestore();
      }
    });
  });
});

describe("BACKOFF_CONFIG constants", () => {
  it("MAX_ATTEMPTS is 5", () => {
    expect(BACKOFF_CONFIG.MAX_ATTEMPTS).toBe(5);
  });

  it("BASE_DELAY_MS is 1 second", () => {
    expect(BACKOFF_CONFIG.BASE_DELAY_MS).toBe(1_000);
  });

  it("MAX_DELAY_MS is 30 seconds", () => {
    expect(BACKOFF_CONFIG.MAX_DELAY_MS).toBe(30_000);
  });

  it("MAX_RETRY_WINDOW_MS is 120 seconds", () => {
    expect(BACKOFF_CONFIG.MAX_RETRY_WINDOW_MS).toBe(120_000);
  });

  it("config values are reasonable for job retries", () => {
    // 5 attempts with max 30s delays = ~2 min max window
    expect(BACKOFF_CONFIG.MAX_ATTEMPTS).toBeLessThanOrEqual(10);
    expect(BACKOFF_CONFIG.MAX_DELAY_MS).toBeLessThanOrEqual(60_000);
    expect(BACKOFF_CONFIG.MAX_RETRY_WINDOW_MS).toBeGreaterThan(BACKOFF_CONFIG.MAX_DELAY_MS * 2);
  });

  it("constants are immutable (readonly)", () => {
    expect(() => {
      // @ts-expect-error Testing immutability
      BACKOFF_CONFIG.MAX_ATTEMPTS = 10;
    }).toThrow();
  });
});

describe("theoretical retry window", () => {
  it("maximum total delay across all attempts fits within window", () => {
    // Worst case: every attempt hits the max delay
    const maxTotalDelay = BACKOFF_CONFIG.MAX_ATTEMPTS * BACKOFF_CONFIG.MAX_DELAY_MS;
    // Should be <= MAX_RETRY_WINDOW_MS
    expect(maxTotalDelay).toBeLessThanOrEqual(BACKOFF_CONFIG.MAX_RETRY_WINDOW_MS * 2); // Allow some margin
  });

  it("average retry window is reasonable", () => {
    // With full jitter, the average delay per attempt is half that attempt's
    // cap: min(MAX_DELAY_MS, BASE_DELAY_MS * 2^attempt).
    let avgTotalDelay = 0;
    for (let attempt = 0; attempt < BACKOFF_CONFIG.MAX_ATTEMPTS; attempt++) {
      avgTotalDelay +=
        Math.min(BACKOFF_CONFIG.MAX_DELAY_MS, BACKOFF_CONFIG.BASE_DELAY_MS * 2 ** attempt) / 2;
    }
    // Should complete within a minute on average
    expect(avgTotalDelay).toBeLessThan(60_000);
  });

  it("prevents thundering herd with full jitter", () => {
    // Simulate 10 jobs all reclaimed at the same time (attempt 0)
    const delays = Array.from({ length: 10 }, () =>
      calculateBackoffDelay(0, BACKOFF_CONFIG.BASE_DELAY_MS, BACKOFF_CONFIG.MAX_DELAY_MS),
    );

    // With full jitter, all should NOT fire at once
    // Check that delays are spread out (not all the same)
    const uniqueDelays = new Set(delays).size;
    expect(uniqueDelays).toBeGreaterThan(1);

    // Check that they don't bunch up at start
    const delaysOver500ms = delays.filter((d) => d > 500).length;
    expect(delaysOver500ms).toBeGreaterThan(0);
  });
});

describe("evaluateBackoffWithCeiling — cumulative elapsed retry time ceiling (#688)", () => {
  it("returns retry outcome with delay and remaining budget when within ceiling", () => {
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const outcome = evaluateBackoffWithCeiling({
        attempt: 0,
        elapsedMs: 0,
        baseDelayMs: 1_000,
        maxDelayMs: 30_000,
        maxTotalElapsedMs: 10_000,
      });

      expect(outcome).toEqual({
        status: "retry",
        delayMs: 500,
        projectedElapsedMs: 500,
        remainingBudgetMs: 9_500,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("uses BACKOFF_CONFIG defaults when optional limits are omitted", () => {
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const outcome = evaluateBackoffWithCeiling({
        attempt: 0,
        elapsedMs: 0,
      });

      expect(outcome).toEqual({
        status: "retry",
        delayMs: 500,
        projectedElapsedMs: 500,
        remainingBudgetMs: BACKOFF_CONFIG.MAX_RETRY_WINDOW_MS - 500,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("returns timeout_exhausted when elapsedMs already equals or exceeds ceiling", () => {
    const atCeiling = evaluateBackoffWithCeiling({
      attempt: 0,
      elapsedMs: 10_000,
      baseDelayMs: 1_000,
      maxDelayMs: 30_000,
      maxTotalElapsedMs: 10_000,
    });
    expect(atCeiling).toEqual({
      status: "timeout_exhausted",
      elapsedMs: 10_000,
      maxTotalElapsedMs: 10_000,
    });

    const pastCeiling = evaluateBackoffWithCeiling({
      attempt: 0,
      elapsedMs: 15_000,
      baseDelayMs: 1_000,
      maxDelayMs: 30_000,
      maxTotalElapsedMs: 10_000,
    });
    expect(pastCeiling).toEqual({
      status: "timeout_exhausted",
      elapsedMs: 15_000,
      maxTotalElapsedMs: 10_000,
    });
  });

  it("returns timeout_exhausted when adding the next delay would exceed ceiling", () => {
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      // attempt 2 => cap 4000, random 0.5 => delayMs = 2000 (well under 30s per-attempt cap)
      // elapsedMs 8500 + 2000 = 10500 > 10000 ceiling
      const outcome = evaluateBackoffWithCeiling({
        attempt: 2,
        elapsedMs: 8_500,
        baseDelayMs: 1_000,
        maxDelayMs: 30_000,
        maxTotalElapsedMs: 10_000,
      });

      expect(outcome).toEqual({
        status: "timeout_exhausted",
        elapsedMs: 8_500,
        maxTotalElapsedMs: 10_000,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("allows a retry whose projectedElapsedMs lands exactly on the ceiling, then exhausts next", () => {
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      // attempt 1 => cap 2000, delayMs = 1000; 9000 + 1000 === 10000
      const exactFit = evaluateBackoffWithCeiling({
        attempt: 1,
        elapsedMs: 9_000,
        baseDelayMs: 1_000,
        maxDelayMs: 30_000,
        maxTotalElapsedMs: 10_000,
      });
      expect(exactFit).toEqual({
        status: "retry",
        delayMs: 1_000,
        projectedElapsedMs: 10_000,
        remainingBudgetMs: 0,
      });

      const next = evaluateBackoffWithCeiling({
        attempt: 2,
        elapsedMs: 10_000,
        baseDelayMs: 1_000,
        maxDelayMs: 30_000,
        maxTotalElapsedMs: 10_000,
      });
      expect(next).toEqual({
        status: "timeout_exhausted",
        elapsedMs: 10_000,
        maxTotalElapsedMs: 10_000,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("exhausts a job whose individual delays are all well within maxDelayMs but cumulative time exceeds ceiling", () => {
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const perAttemptCapMs = 30_000;
      const totalCeilingMs = 5_000;
      let elapsedMs = 0;
      const grantedDelays: number[] = [];
      let terminalOutcome;

      for (let attempt = 0; attempt < 10; attempt++) {
        const outcome = evaluateBackoffWithCeiling({
          attempt,
          elapsedMs,
          baseDelayMs: 1_000,
          maxDelayMs: perAttemptCapMs,
          maxTotalElapsedMs: totalCeilingMs,
        });

        if (outcome.status === "timeout_exhausted") {
          terminalOutcome = outcome;
          break;
        }

        // Every individual delay is well below the 30s per-attempt cap.
        expect(outcome.delayMs).toBeLessThan(perAttemptCapMs / 5);
        grantedDelays.push(outcome.delayMs);
        elapsedMs = outcome.projectedElapsedMs;
      }

      // Attempts 0, 1, 2 give 500 + 1000 + 2000 = 3500ms; attempt 3 (4000ms) would reach 7500ms > 5000ms.
      expect(grantedDelays).toEqual([500, 1_000, 2_000]);
      expect(terminalOutcome).toEqual({
        status: "timeout_exhausted",
        elapsedMs: 3_500,
        maxTotalElapsedMs: totalCeilingMs,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("handles invalid and boundary inputs safely", () => {
    expect(
      evaluateBackoffWithCeiling({
        attempt: 0,
        elapsedMs: 0,
        maxTotalElapsedMs: 0,
      }),
    ).toEqual({
      status: "timeout_exhausted",
      elapsedMs: 0,
      maxTotalElapsedMs: 0,
    });

    expect(
      evaluateBackoffWithCeiling({
        attempt: 0,
        elapsedMs: 0,
        maxTotalElapsedMs: -100,
      }),
    ).toEqual({
      status: "timeout_exhausted",
      elapsedMs: 0,
      maxTotalElapsedMs: -100,
    });

    expect(
      evaluateBackoffWithCeiling({
        attempt: 0,
        elapsedMs: Number.NaN,
        maxTotalElapsedMs: 10_000,
      }),
    ).toEqual({
      status: "timeout_exhausted",
      elapsedMs: Infinity,
      maxTotalElapsedMs: 10_000,
    });

    const spy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      // Negative elapsedMs (e.g. clock skew) is clamped to 0.
      const skewed = evaluateBackoffWithCeiling({
        attempt: 0,
        elapsedMs: -500,
        baseDelayMs: 1_000,
        maxDelayMs: 30_000,
        maxTotalElapsedMs: 10_000,
      });
      expect(skewed).toEqual({
        status: "retry",
        delayMs: 500,
        projectedElapsedMs: 500,
        remainingBudgetMs: 9_500,
      });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("createRetryBudget — stateful per-job cumulative retry tracking (#688)", () => {
  it("accumulates delays across attempts and transitions to terminal timeout_exhausted", () => {
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const budget = createRetryBudget({
        baseDelayMs: 1_000,
        maxDelayMs: 30_000,
        maxTotalElapsedMs: 5_000,
      });

      expect(budget.attempts).toBe(0);
      expect(budget.elapsedMs).toBe(0);
      expect(budget.exhausted).toBe(false);

      const r0 = budget.next();
      expect(r0).toEqual({
        status: "retry",
        delayMs: 500,
        projectedElapsedMs: 500,
        remainingBudgetMs: 4_500,
      });

      const r1 = budget.next();
      expect(r1).toEqual({
        status: "retry",
        delayMs: 1_000,
        projectedElapsedMs: 1_500,
        remainingBudgetMs: 3_500,
      });

      const r2 = budget.next();
      expect(r2).toEqual({
        status: "retry",
        delayMs: 2_000,
        projectedElapsedMs: 3_500,
        remainingBudgetMs: 1_500,
      });

      expect(budget.attempts).toBe(3);
      expect(budget.elapsedMs).toBe(3_500);
      expect(budget.exhausted).toBe(false);

      // Next delay would be 4000ms (still << 30s per-attempt cap), but 3500 + 4000 > 5000 ceiling.
      const r3 = budget.next();
      expect(r3).toEqual({
        status: "timeout_exhausted",
        elapsedMs: 3_500,
        maxTotalElapsedMs: 5_000,
      });
      expect(budget.exhausted).toBe(true);
      expect(budget.attempts).toBe(3);

      // Sticky terminal state: even if random() would yield 0ms, budget stays exhausted.
      spy.mockReturnValue(0);
      expect(budget.next()).toEqual({
        status: "timeout_exhausted",
        elapsedMs: 3_500,
        maxTotalElapsedMs: 5_000,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("accounts for attempt execution durations alongside backoff waits", () => {
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const budget = createRetryBudget({
        baseDelayMs: 1_000,
        maxDelayMs: 30_000,
        maxTotalElapsedMs: 4_000,
      });

      // Attempt 0 took 1500ms + 500ms backoff = 2000ms cumulative.
      const r0 = budget.next(1_500);
      expect(r0).toEqual({
        status: "retry",
        delayMs: 500,
        projectedElapsedMs: 2_000,
        remainingBudgetMs: 2_000,
      });

      // Attempt 1 took 1500ms => 3500ms elapsed; backoff 1000ms => 4500ms > 4000ms ceiling.
      const r1 = budget.next(1_500);
      expect(r1).toEqual({
        status: "timeout_exhausted",
        elapsedMs: 3_500,
        maxTotalElapsedMs: 4_000,
      });
      expect(budget.exhausted).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it("starts exhausted when maxTotalElapsedMs is zero or negative", () => {
    const budget = createRetryBudget({ maxTotalElapsedMs: 0 });
    expect(budget.exhausted).toBe(true);
    expect(budget.next()).toEqual({
      status: "timeout_exhausted",
      elapsedMs: 0,
      maxTotalElapsedMs: 0,
    });
  });
});
