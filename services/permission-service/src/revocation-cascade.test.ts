import { describe, expect, it } from "vitest";
import {
  InMemoryTokenCache,
  RevocationCascadeManager,
  RevocationError,
} from "./revocation-cascade";

describe("RevocationCascadeManager", () => {
  it("cascades grant revocation to invalidate all already-issued derived session tokens before their independent expiry", () => {
    let currentTime = 1_700_000_000_000;
    const cache = new InMemoryTokenCache();
    const manager = new RevocationCascadeManager({
      now: () => currentTime,
      tokenCache: cache,
    });

    manager.createGrant({
      id: "grant-1",
      origin: "https://app.example.com",
      accountId: "GABCDEF1234567890",
      capabilities: ["connect", "view_address", "sign"],
    });

    const tokenA = manager.issueSessionToken("grant-1", {
      tokenId: "sess-a",
      ttlMs: 3_600_000, // 1 hour independent validity
    });
    const tokenB = manager.issueSessionToken("grant-1", {
      tokenId: "sess-b",
      ttlMs: 7_200_000, // 2 hours independent validity
    });

    // Both tokens are valid and cached prior to revocation
    expect(cache.get(tokenA.tokenId)).toBeDefined();
    expect(cache.get(tokenB.tokenId)).toBeDefined();
    expect(manager.validateSessionToken(tokenA.tokenId).valid).toBe(true);
    expect(manager.validateSessionToken(tokenB.tokenId).valid).toBe(true);

    // Advance time by 1 minute (well before token expiry) and revoke the grant
    currentTime += 60_000;
    const result = manager.revokeGrant("grant-1");

    expect(result.alreadyRevoked).toBe(false);
    expect(result.revokedAt).toBe(currentTime);
    expect(result.invalidatedTokenIds).toEqual(["sess-a", "sess-b"]);

    // Underlying grant is revoked
    const grant = manager.getGrant("grant-1");
    expect(grant?.revokedAt).toBe(currentTime);

    // Derived tokens are evicted from cache and rejected despite future expiresAt
    expect(cache.get(tokenA.tokenId)).toBeUndefined();
    expect(cache.get(tokenB.tokenId)).toBeUndefined();
    expect(currentTime).toBeLessThan(tokenA.expiresAt);
    expect(currentTime).toBeLessThan(tokenB.expiresAt);

    expect(manager.validateSessionToken(tokenA.tokenId)).toEqual({
      valid: false,
      reason: "token_revoked",
    });
    expect(manager.validateSessionToken(tokenB.tokenId)).toEqual({
      valid: false,
      reason: "token_revoked",
    });
  });

  it("rejects a stale cached token if its underlying grant was revoked", () => {
    let currentTime = 1_700_000_000_000;
    const cache = new InMemoryTokenCache();
    const manager = new RevocationCascadeManager({
      now: () => currentTime,
      tokenCache: cache,
    });

    manager.createGrant({
      id: "grant-stale",
      origin: "https://dex.example.com",
      accountId: "GABCDEF1234567890",
      capabilities: ["connect"],
    });

    const token = manager.issueSessionToken("grant-stale", {
      tokenId: "sess-stale",
      ttlMs: 3_600_000,
    });

    // Simulate an external/stale cache clone that missed eviction
    const staleCopy = { ...token };
    currentTime += 10_000;
    manager.revokeGrant("grant-stale");
    cache.set(token.tokenId, staleCopy);

    // Validation still checks the underlying grant and rejects + evicts the stale entry
    expect(manager.validateSessionToken(token.tokenId)).toEqual({
      valid: false,
      reason: "grant_revoked",
    });
    expect(cache.get(token.tokenId)).toBeUndefined();
  });

  it("does not invalidate session tokens derived from other active grants", () => {
    const currentTime = 1_700_000_000_000;
    const manager = new RevocationCascadeManager({ now: () => currentTime });

    manager.createGrant({
      id: "grant-1",
      origin: "https://app-a.example.com",
      accountId: "GABCDEF1234567890",
      capabilities: ["connect"],
    });
    manager.createGrant({
      id: "grant-2",
      origin: "https://app-b.example.com",
      accountId: "GABCDEF1234567890",
      capabilities: ["connect", "sign"],
    });

    manager.issueSessionToken("grant-1", { tokenId: "sess-1", ttlMs: 60_000 });
    manager.issueSessionToken("grant-2", { tokenId: "sess-2", ttlMs: 60_000 });

    manager.revokeGrant("grant-1");

    expect(manager.validateSessionToken("sess-1")).toEqual({
      valid: false,
      reason: "token_revoked",
    });
    expect(manager.validateSessionToken("sess-2").valid).toBe(true);
  });

  it("prevents issuing new session tokens after a grant is revoked", () => {
    const manager = new RevocationCascadeManager({ now: () => 1_700_000_000_000 });

    manager.createGrant({
      id: "grant-revoked",
      origin: "https://app.example.com",
      accountId: "GABCDEF1234567890",
      capabilities: ["connect"],
    });
    manager.revokeGrant("grant-revoked");

    expect(() =>
      manager.issueSessionToken("grant-revoked", {
        tokenId: "sess-after-revoke",
        ttlMs: 60_000,
      }),
    ).toThrow(RevocationError);

    try {
      manager.issueSessionToken("grant-revoked", {
        tokenId: "sess-after-revoke",
        ttlMs: 60_000,
      });
    } catch (err) {
      expect(err).toBeInstanceOf(RevocationError);
      expect((err as RevocationError).code).toBe("GRANT_REVOKED");
    }
  });

  it("treats repeated revocation of the same grant as idempotent", () => {
    let currentTime = 1_700_000_000_000;
    const manager = new RevocationCascadeManager({ now: () => currentTime });

    manager.createGrant({
      id: "grant-idem",
      origin: "https://app.example.com",
      accountId: "GABCDEF1234567890",
      capabilities: ["connect"],
    });
    manager.issueSessionToken("grant-idem", { tokenId: "sess-1", ttlMs: 60_000 });

    const first = manager.revokeGrant("grant-idem");
    expect(first.alreadyRevoked).toBe(false);
    expect(first.invalidatedTokenIds).toEqual(["sess-1"]);

    currentTime += 5_000;
    const second = manager.revokeGrant("grant-idem");
    expect(second.alreadyRevoked).toBe(true);
    expect(second.revokedAt).toBe(first.revokedAt);
    expect(second.invalidatedTokenIds).toEqual([]);
  });

  it("rejects expired session tokens even when the underlying grant is still active", () => {
    let currentTime = 1_700_000_000_000;
    const manager = new RevocationCascadeManager({ now: () => currentTime });

    manager.createGrant({
      id: "grant-active",
      origin: "https://app.example.com",
      accountId: "GABCDEF1234567890",
      capabilities: ["connect"],
    });
    manager.issueSessionToken("grant-active", { tokenId: "sess-short", ttlMs: 1_000 });

    currentTime += 1_000;
    expect(manager.validateSessionToken("sess-short")).toEqual({
      valid: false,
      reason: "token_expired",
    });
  });

  it("throws GRANT_NOT_FOUND when revoking or issuing for a nonexistent grant", () => {
    const manager = new RevocationCascadeManager();

    expect(() => manager.revokeGrant("missing-grant")).toThrow(RevocationError);
    expect(() =>
      manager.issueSessionToken("missing-grant", { tokenId: "sess-x", ttlMs: 1_000 }),
    ).toThrow(RevocationError);
    expect(manager.validateSessionToken("unknown-token")).toEqual({
      valid: false,
      reason: "token_not_found",
    });
  });
});
