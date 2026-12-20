import { describe, expect, it, vi } from "vitest";
import { createCompilerCache } from "./compiler-cache";

/** A populate we can hold open to prove concurrency shares one call. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("compiler cache single-flight (#980)", () => {
  it("two concurrent jobs for different contracts share ONE toolchain populate", async () => {
    const cache = createCompilerCache();
    const gate = deferred<string>();
    const populate = vi.fn(() => gate.promise);

    // Two "jobs" (different contracts) both need toolchain 1.94.0, uncached.
    const jobA = cache.getOrPopulate("1.94.0", populate);
    const jobB = cache.getOrPopulate("1.94.0", populate);

    expect(populate).toHaveBeenCalledTimes(1); // not two redundant installs

    gate.resolve("/opt/toolchains/1.94.0");
    await expect(jobA).resolves.toBe("/opt/toolchains/1.94.0");
    await expect(jobB).resolves.toBe("/opt/toolchains/1.94.0");
    expect(cache.has("1.94.0")).toBe(true);
  });

  it("different toolchain versions populate independently", async () => {
    const cache = createCompilerCache();
    const populateA = vi.fn(async () => "toolchain-A");
    const populateB = vi.fn(async () => "toolchain-B");

    const [a, b] = await Promise.all([
      cache.getOrPopulate("1.94.0", populateA),
      cache.getOrPopulate("1.93.0", populateB),
    ]);
    expect(a).toBe("toolchain-A");
    expect(b).toBe("toolchain-B");
    expect(populateA).toHaveBeenCalledTimes(1);
    expect(populateB).toHaveBeenCalledTimes(1);
  });

  it("a populated version is served from cache without re-populating", async () => {
    const cache = createCompilerCache();
    const populate = vi.fn(async () => "cached");
    await cache.getOrPopulate("1.94.0", populate);
    await cache.getOrPopulate("1.94.0", populate);
    expect(populate).toHaveBeenCalledTimes(1);
  });

  it("a failed populate propagates to all waiters and retries fresh next time", async () => {
    const cache = createCompilerCache();
    const gate = deferred<string>();
    const populate = vi
      .fn()
      .mockImplementationOnce(() => gate.promise)
      .mockImplementationOnce(async () => "recovered");

    const jobA = cache.getOrPopulate("1.94.0", populate);
    const jobB = cache.getOrPopulate("1.94.0", populate);
    gate.reject(new Error("download failed"));

    await expect(jobA).rejects.toThrow("download failed");
    await expect(jobB).rejects.toThrow("download failed");
    expect(cache.has("1.94.0")).toBe(false);

    // The slot cleared: the next caller retries the populate.
    await expect(cache.getOrPopulate("1.94.0", populate)).resolves.toBe("recovered");
    expect(populate).toHaveBeenCalledTimes(2);
  });

  it("invalidate drops the cached value so the next call re-populates", async () => {
    const cache = createCompilerCache();
    const populate = vi
      .fn()
      .mockResolvedValueOnce("v1")
      .mockResolvedValueOnce("v2");
    expect(await cache.getOrPopulate("1.94.0", populate)).toBe("v1");
    cache.invalidate("1.94.0");
    expect(cache.has("1.94.0")).toBe(false);
    expect(await cache.getOrPopulate("1.94.0", populate)).toBe("v2");
  });
});
