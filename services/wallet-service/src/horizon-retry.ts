// Horizon request retry wrapper (#968).
//
// Testnet Horizon flaps: a request that would succeed on a second attempt
// fails the first with a timeout or a transient 5xx. This module wraps a
// single send in bounded retries WITHOUT hiding the boundary semantics:
//
//  - A response that resolves with `elapsed >= timeoutMs` counts as a
//    timeout. The comparison is deliberately NON-STRICT (`>=`, not `>`): a
//    reply arriving at exactly the configured deadline is treated as a
//    timeout and retried, so the boundary is a deterministic rule rather
//    than an accident of which timer happened to fire first.
//  - The losing branch of the timeout race is always handled, so a send
//    that resolves after the watchdog fired cannot produce an unhandled
//    rejection.
//  - Retryability is the caller's call via `isRetryable`; the default
//    retries timeouts, fetch-level TypeErrors, and HTTP 5xx, and aborts
//    immediately on everything else (4xx is a real answer, not flakiness).
//
// All clocks and sleeps are injectable so tests never wait on real timers.

export class HorizonTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`Horizon request timed out after ${timeoutMs}ms`);
    this.name = "HorizonTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export interface HorizonRetryOptions {
  /** Per-attempt deadline. A response measured at/after this is a timeout. */
  timeoutMs: number;
  /** Total attempts including the first. Default 3. */
  maxAttempts?: number;
  /** First backoff delay; doubles per retry, capped at maxDelayMs. Default 250. */
  baseDelayMs?: number;
  /** Backoff ceiling. Default 2000. */
  maxDelayMs?: number;
  /** Injectable sleep (tests). Default: real setTimeout. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable clock (tests). Default: Date.now. */
  now?: () => number;
  /** Decide whether an attempt failure may be retried. Default: timeouts,
   * TypeError (fetch network failure), and HTTP status >= 500. */
  isRetryable?: (error: unknown) => boolean;
}

type Outcome<T> =
  | { kind: "value"; value: T }
  | { kind: "error"; error: unknown }
  | { kind: "timeout" };

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const defaultNow = () => Date.now();

function defaultIsRetryable(error: unknown): boolean {
  if (error instanceof HorizonTimeoutError || error instanceof TypeError) {
    return true;
  }
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 500;
}

/**
 * Run `send` until it produces a value, a non-retryable error, or attempts
 * are exhausted. Throws the last error (a HorizonTimeoutError for timeouts).
 */
export async function requestHorizonWithRetry<T>(
  send: () => Promise<T>,
  options: HorizonRetryOptions,
): Promise<T> {
  const { timeoutMs } = options;
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 250;
  const maxDelayMs = options.maxDelayMs ?? 2_000;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? defaultNow;
  const isRetryable = options.isRetryable ?? defaultIsRetryable;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) {
      await sleep(Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs));
    }

    const startedAt = now();
    const sendOutcome = send().then(
      (value): Outcome<T> => ({ kind: "value", value }),
      (error): Outcome<T> => ({ kind: "error", error }),
    );
    let outcome: Outcome<T> = await Promise.race([
      sendOutcome,
      sleep(timeoutMs).then((): Outcome<T> => ({ kind: "timeout" })),
    ]);

    // Boundary rule: elapsed >= timeoutMs ⇒ timeout, even if `send` won the
    // race. This makes "arrives exactly at the deadline" deterministically a
    // timeout instead of depending on timer/subscription ordering.
    if (outcome.kind === "value" && now() - startedAt >= timeoutMs) {
      outcome = { kind: "timeout" };
    }

    if (outcome.kind === "value") {
      return outcome.value;
    }

    const error =
      outcome.kind === "timeout" ? new HorizonTimeoutError(timeoutMs) : outcome.error;
    if (!isRetryable(error) || attempt === maxAttempts - 1) {
      throw error;
    }
  }

  // Unreachable: the loop either returns or throws on the last attempt.
  throw new Error("unreachable");
}
