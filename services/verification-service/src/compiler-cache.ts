// Compiler toolchain cache population (#980).
//
// Verification builds run inside per-toolchain images/binaries that are
// expensive to fetch and install. The cache is keyed by toolchain version:
// the FIRST job needing a version populates it; every other job for that
// version waits on the same in-flight populate instead of starting a
// redundant download — two parallel installers would waste bandwidth and
// could corrupt the cache by writing concurrently.
//
// `createCompilerCache` provides single-flight `getOrPopulate`:
//
//  - Concurrent callers for the SAME version share ONE populate promise.
//  - Different versions populate independently (no head-of-line blocking).
//  - A failed populate clears the slot so a later call retries fresh —
//    the error still propagates to every waiter of that attempt.
//  - Populate functions must be idempotent-ish on the caller side; this
//    module guarantees only that they run once per version at a time.

export interface CompilerCache {
  /**
   * Return the cached value for `version`, populating via `populate` if
   * absent. Concurrent calls for the same version await the same populate.
   */
  getOrPopulate<T>(version: string, populate: () => Promise<T>): Promise<T>;
  /** Whether `version` currently has a cached value. */
  has(version: string): boolean;
  /** Drop a cached version (e.g. toolchain revoked). */
  invalidate(version: string): void;
}

export function createCompilerCache(): CompilerCache {
  const values = new Map<string, unknown>();
  // In-flight populates keyed by version — the single-flight lock.
  const inflight = new Map<string, Promise<unknown>>();

  return {
    getOrPopulate<T>(version: string, populate: () => Promise<T>): Promise<T> {
      if (values.has(version)) {
        return Promise.resolve(values.get(version) as T);
      }
      let pending = inflight.get(version);
      if (!pending) {
        pending = (async () => {
          const value = await populate();
          values.set(version, value);
          return value;
        })();
        inflight.set(version, pending);
        // Clear the slot when the attempt settles — success leaves the value
        // cached; failure lets the next caller retry the populate. `then`
        // with both handlers keeps the bookkeeping branch handled.
        pending.then(
          () => inflight.delete(version),
          () => inflight.delete(version),
        );
      }
      return pending as Promise<T>;
    },
    has(version) {
      return values.has(version);
    },
    invalidate(version) {
      values.delete(version);
      // A populate already in flight still completes and re-caches — the
      // caller asked to drop the VALUE, not cancel the install. If they need
      // cancellation that's a populate-side concern.
    },
  };
}
