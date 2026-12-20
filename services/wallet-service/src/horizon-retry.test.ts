import { describe, expect, it, vi } from "vitest";
import {
  HorizonTimeoutError,
  requestHorizonWithRetry,
  type HorizonRetryOptions,
} from "./horizon-retry";

// Instant clock/sleep seams: no real timers, fully deterministic ordering.
const instantSleep = () => Promise.resolve();
const instantNow = () => 0;

function opts(overrides: Partial<HorizonRetryOptions> = {}): HorizonRetryOptions {
  return {
    timeoutMs: 1_000,
    sleep: instantSleep,
    now: instantNow,
    ...overrides,
  };
}

describe("requestHorizonWithRetry", () => {
  it("returns the value on the happy path without retrying", async () => {
    const send = vi.fn(async () => "ok");
    await expect(requestHorizonWithRetry(send, opts())).resolves.toBe("ok");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("treats a response arriving at exactly the timeout boundary as a timeout", async () => {
    // The clock jumps to startedAt + timeoutMs inside send(): the response is
    // measured at EXACTLY the deadline. The non-strict `>=` rule makes this a
    // timeout — the second attempt, which lands inside the window, succeeds.
    let t = 0;
    const send = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(async () => {
        t += 1_000; // elapsed == timeoutMs on attempt 1
        return "late";
      })
      .mockImplementationOnce(async () => {
        t += 1; // elapsed == 1ms on attempt 2
        return "ok";
      });

    const result = await requestHorizonWithRetry(send, opts({ now: () => t }));
    expect(result).toBe("ok");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("treats a response arriving after the boundary as a timeout too", async () => {
    let t = 0;
    const send = vi.fn(async () => {
      t += 1_001;
      return "late";
    });

    await expect(
      requestHorizonWithRetry(send, opts({ now: () => t, maxAttempts: 1 })),
    ).rejects.toBeInstanceOf(HorizonTimeoutError);
  });

  it("retries a request that never resolves and throws HorizonTimeoutError", async () => {
    const send = vi.fn(() => new Promise<string>(() => {})); // never settles
    await expect(
      requestHorizonWithRetry(send, opts({ maxAttempts: 2 })),
    ).rejects.toBeInstanceOf(HorizonTimeoutError);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("does not retry non-retryable errors", async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error("bad request"), { status: 400 });
    });
    await expect(requestHorizonWithRetry(send, opts())).rejects.toMatchObject({
      status: 400,
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("retries transient 5xx and fetch-level failures", async () => {
    const send = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(Object.assign(new Error("unavailable"), { status: 503 }))
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce("ok");

    await expect(requestHorizonWithRetry(send, opts())).resolves.toBe("ok");
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("honors a custom isRetryable predicate", async () => {
    const send = vi.fn(async () => {
      throw new Error("permanent");
    });
    await expect(
      requestHorizonWithRetry(send, opts({ isRetryable: () => true, maxAttempts: 2 })),
    ).rejects.toThrow("permanent");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("backs off between attempts with exponential delays capped at maxDelayMs", async () => {
    const delays: number[] = [];
    const send = vi.fn(async () => {
      throw new HorizonTimeoutError(1_000);
    });

    await expect(
      requestHorizonWithRetry(send, {
        timeoutMs: 1_000,
        maxAttempts: 4,
        baseDelayMs: 100,
        maxDelayMs: 150,
        sleep: async (ms) => {
          delays.push(ms);
        },
        now: instantNow,
      }),
    ).rejects.toBeInstanceOf(HorizonTimeoutError);

    // The sleep seam serves both the per-attempt watchdog (timeoutMs = 1000)
    // and the inter-attempt backoff; filtering out the watchdog calls leaves
    // exactly the exponential backoff sequence, capped at maxDelayMs.
    const backoff = delays.filter((d) => d !== 1_000);
    expect(backoff).toEqual([100, 150, 150]);
  });
});
