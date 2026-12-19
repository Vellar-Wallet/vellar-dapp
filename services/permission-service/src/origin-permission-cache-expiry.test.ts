import { describe, expect, it } from "vitest";
import { OriginPermissionCache } from "./origin-permission-cache";

/** #929: a read at the exact expiry instant, across the documented TTL range. */
describe("OriginPermissionCache at the exact expiry instant (#929)", () => {
  const ORIGIN = "https://app.example";

  for (const ttlMs of [1_000, 24 * 60 * 60 * 1_000]) {
    it(`treats an entry as expired at exactly ${ttlMs} ms`, () => {
      let now = 5_000;
      const cache = new OriginPermissionCache<string>({ ttlMs, now: () => now });
      cache.set(ORIGIN, "granted");

      now = 5_000 + ttlMs - 1;
      expect(cache.get(ORIGIN)).toBe("granted");

      now = 5_000 + ttlMs;
      expect(cache.get(ORIGIN)).toBeUndefined();
    });
  }

  it("evicts on that read, so an earlier clock reading cannot revive it", () => {
    let now = 0;
    const cache = new OriginPermissionCache<string>({ ttlMs: 1_000, now: () => now });
    cache.set(ORIGIN, "granted");
    now = 1_000;
    cache.get(ORIGIN);
    now = 999;
    expect(cache.get(ORIGIN)).toBeUndefined();
  });
});
