/**
 * Exponential backoff with full jitter for job retries.
 *
 * Used by the reaper (M7) to calculate how long a stranded job should wait
 * before re-claiming, based on how many times it has already been attempted.
 */

import { retryWithJitter } from "@vellar/service-kit";

/**
 * Calculates exponential backoff delay with full jitter.
 *
 * Delegates to the shared `retryWithJitter` helper in
 * packages/service-kit (issue #549) so the jittered-retry pattern is
 * defined once rather than duplicated across services.
 *
 * Formula: random(0, min(cap, base * 2^attempt))
 *
 * Full jitter prevents thundering herd — all retrying jobs do NOT fire
 * simultaneously after a downstream outage or worker crash.
 *
 * @param attempt - Zero-based attempt number (0 = first retry after stranded)
 * @param baseDelayMs - Base delay in ms (default: 1000ms)
 * @param maxDelayMs - Maximum delay cap in ms (default: 30s)
 * @returns Delay in milliseconds before next retry
 *
 * @example
 * calculateBackoffDelay(0) // 0–1000ms (first reclaim attempt)
 * calculateBackoffDelay(1) // 0–2000ms (second reclaim attempt)
 * calculateBackoffDelay(2) // 0–4000ms (third reclaim attempt)
 * calculateBackoffDelay(5) // 0–30000ms (capped, exponential would exceed)
 */
export function calculateBackoffDelay(
  attempt: number,
  baseDelayMs = 1_000,
  maxDelayMs = 30_000,
): number {
  return retryWithJitter(attempt, { baseDelayMs, maxDelayMs });
}

/**
 * Discriminated outcome of evaluating backoff against a cumulative elapsed
 * retry time ceiling (issue #688).
 */
export type BackoffOutcome =
  | {
      /** Another retry is permitted within the total elapsed time ceiling. */
      status: "retry";
      /** Delay in milliseconds before the next retry attempt. */
      delayMs: number;
      /** Cumulative elapsed retry time in ms after waiting `delayMs`. */
      projectedElapsedMs: number;
      /** Remaining retry time budget in ms after waiting `delayMs`. */
      remainingBudgetMs: number;
    }
  | {
      /** Total cumulative elapsed retry time ceiling has been reached or exceeded. */
      status: "timeout_exhausted";
      /** Cumulative elapsed retry time in ms when the ceiling was exhausted. */
      elapsedMs: number;
      /** Configured cumulative elapsed retry time ceiling in ms. */
      maxTotalElapsedMs: number;
    };

export interface BackoffCeilingOptions {
  /** Zero-based attempt number (0 = first retry). */
  attempt: number;
  /** Cumulative elapsed retry time already spent by this job in milliseconds. */
  elapsedMs: number;
  /** Base delay in ms for exponential backoff (default: BACKOFF_CONFIG.BASE_DELAY_MS). */
  baseDelayMs?: number;
  /** Maximum per-attempt delay cap in ms (default: BACKOFF_CONFIG.MAX_DELAY_MS). */
  maxDelayMs?: number;
  /** Ceiling on total cumulative elapsed retry time in ms (default: BACKOFF_CONFIG.MAX_RETRY_WINDOW_MS). */
  maxTotalElapsedMs?: number;
}

/**
 * Evaluates exponential backoff with full jitter against a ceiling on total
 * cumulative elapsed retry time across all attempts for one job (issue #688).
 *
 * A per-attempt delay cap bounds each individual wait, while `maxTotalElapsedMs`
 * bounds the total cumulative retry duration. Once elapsed time reaches or would
 * exceed `maxTotalElapsedMs`, this returns a distinct `"timeout_exhausted"`
 * outcome instead of scheduling another retry.
 */
export function evaluateBackoffWithCeiling(options: BackoffCeilingOptions): BackoffOutcome {
  const {
    attempt,
    elapsedMs,
    baseDelayMs = BACKOFF_CONFIG.BASE_DELAY_MS,
    maxDelayMs = BACKOFF_CONFIG.MAX_DELAY_MS,
    maxTotalElapsedMs = BACKOFF_CONFIG.MAX_RETRY_WINDOW_MS,
  } = options;

  const safeElapsedMs = Number.isNaN(elapsedMs) ? Infinity : Math.max(0, elapsedMs);

  if (!(maxTotalElapsedMs > 0) || safeElapsedMs >= maxTotalElapsedMs) {
    return {
      status: "timeout_exhausted",
      elapsedMs: safeElapsedMs,
      maxTotalElapsedMs,
    };
  }

  const delayMs = calculateBackoffDelay(attempt, baseDelayMs, maxDelayMs);
  const projectedElapsedMs = safeElapsedMs + delayMs;

  if (projectedElapsedMs > maxTotalElapsedMs) {
    return {
      status: "timeout_exhausted",
      elapsedMs: safeElapsedMs,
      maxTotalElapsedMs,
    };
  }

  return {
    status: "retry",
    delayMs,
    projectedElapsedMs,
    remainingBudgetMs: maxTotalElapsedMs - projectedElapsedMs,
  };
}

export interface RetryBudgetOptions {
  /** Base delay in ms for exponential backoff (default: BACKOFF_CONFIG.BASE_DELAY_MS). */
  baseDelayMs?: number;
  /** Maximum per-attempt delay cap in ms (default: BACKOFF_CONFIG.MAX_DELAY_MS). */
  maxDelayMs?: number;
  /** Ceiling on total cumulative elapsed retry time in ms (default: BACKOFF_CONFIG.MAX_RETRY_WINDOW_MS). */
  maxTotalElapsedMs?: number;
}

export interface BackoffRetryBudget {
  /**
   * Evaluates the next retry attempt for a single job.
   *
   * Optionally accepts `attemptDurationMs` (the elapsed time spent running the
   * failed attempt) to include in the cumulative retry time before evaluating
   * the ceiling. Once `"timeout_exhausted"` is returned, the budget remains
   * terminally exhausted on all subsequent calls.
   */
  next(attemptDurationMs?: number): BackoffOutcome;
  /** Number of retry delays already granted. */
  readonly attempts: number;
  /** Cumulative elapsed retry time recorded so far in milliseconds. */
  readonly elapsedMs: number;
  /** Configured cumulative elapsed retry time ceiling in milliseconds. */
  readonly maxTotalElapsedMs: number;
  /** Whether this retry budget has reached the terminal timeout-exhausted state. */
  readonly exhausted: boolean;
}

/**
 * Creates a stateful cumulative retry-time budget for a single job (issue #688).
 *
 * Tracks attempt count and cumulative elapsed time across retries, delegating
 * each decision to `evaluateBackoffWithCeiling`.
 */
export function createRetryBudget(options: RetryBudgetOptions = {}): BackoffRetryBudget {
  const baseDelayMs = options.baseDelayMs ?? BACKOFF_CONFIG.BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? BACKOFF_CONFIG.MAX_DELAY_MS;
  const maxTotalElapsedMs = options.maxTotalElapsedMs ?? BACKOFF_CONFIG.MAX_RETRY_WINDOW_MS;

  let attempts = 0;
  let elapsedMs = 0;
  let exhausted = !(maxTotalElapsedMs > 0);

  return {
    next(attemptDurationMs = 0): BackoffOutcome {
      if (exhausted) {
        return {
          status: "timeout_exhausted",
          elapsedMs,
          maxTotalElapsedMs,
        };
      }

      const safeDurationMs = Number.isNaN(attemptDurationMs)
        ? Infinity
        : Math.max(0, attemptDurationMs);
      const currentElapsedMs = elapsedMs + safeDurationMs;

      const outcome = evaluateBackoffWithCeiling({
        attempt: attempts,
        elapsedMs: currentElapsedMs,
        baseDelayMs,
        maxDelayMs,
        maxTotalElapsedMs,
      });

      if (outcome.status === "timeout_exhausted") {
        elapsedMs = outcome.elapsedMs;
        exhausted = true;
        return outcome;
      }

      elapsedMs = outcome.projectedElapsedMs;
      attempts += 1;
      return outcome;
    },
    get attempts() {
      return attempts;
    },
    get elapsedMs() {
      return elapsedMs;
    },
    get maxTotalElapsedMs() {
      return maxTotalElapsedMs;
    },
    get exhausted() {
      return exhausted;
    },
  };
}

/**
 * Backoff configuration for verification job retries.
 *
 * Policy (idea.md §13, M7 security-audit.md):
 * - Max 5 attempts (1 initial + 4 retries after stranded reclaims)
 * - Exponential backoff with full jitter per reclaim
 * - Maximum per-reclaim delay: ~30 seconds
 * - Maximum total retry window: ~2 minutes across all attempts
 * - After MAX_ATTEMPTS, job moves to dead-letter queue (never retried)
 *
 * This prevents a poisoned job from looping forever and avoids thundering
 * herd when multiple workers encounter an outage simultaneously.
 */
export const BACKOFF_CONFIG = Object.freeze({
  /** Maximum number of attempts including the first (M7). */
  MAX_ATTEMPTS: 5,

  /** Base delay for exponential backoff in milliseconds. */
  BASE_DELAY_MS: 1_000,

  /** Maximum delay cap per reclaim in milliseconds. */
  MAX_DELAY_MS: 30_000,

  /** Total theoretical maximum retry window (sum of all max delays). */
  MAX_RETRY_WINDOW_MS: 120_000,
} as const);
