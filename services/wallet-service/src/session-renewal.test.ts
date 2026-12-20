import { describe, expect, it } from "vitest";
import { createMemorySessionRepository, type SessionRecord } from "./repository";
import { renewSession, SESSION_RENEWAL_TTL_MS } from "./session-renewal";

// Session renewal must fail closed when the passkey credential backing the
// session is revoked between the renewal request and its completion — the
// slide (lastActiveAt/expiresAt) must not happen for a session whose
// authenticating credential no longer exists.

const T0 = new Date("2026-12-20T00:00:00.000Z");

function sessionRecord(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: "sess-1",
    contractId: "CContract",
    network: "testnet",
    createdAt: T0.toISOString(),
    lastActiveAt: T0.toISOString(),
    expiresAt: new Date(T0.getTime() + SESSION_RENEWAL_TTL_MS).toISOString(),
    ...overrides,
  };
}

async function setup(record = sessionRecord()) {
  const sessions = createMemorySessionRepository();
  await sessions.insert(record);
  return sessions;
}

describe("renewSession", () => {
  it("slides a live session forward when the credential is still active", async () => {
    const sessions = await setup();
    const at = new Date(T0.getTime() + 60_000);
    const renewed = await renewSession("sess-1", {
      sessions,
      credentialActive: async () => true,
      now: () => at,
    });
    expect(renewed?.lastActiveAt).toBe(at.toISOString());
    expect(renewed?.expiresAt).toBe(
      new Date(at.getTime() + SESSION_RENEWAL_TTL_MS).toISOString(),
    );
    // The stored record moved too — the slide is real, not just the return value.
    const stored = await sessions.find("sess-1", at);
    expect(stored?.expiresAt).toBe(renewed?.expiresAt);
  });

  it("renews without a credential lookup when none is wired (pre-existing behavior)", async () => {
    const sessions = await setup();
    const at = new Date(T0.getTime() + 60_000);
    const renewed = await renewSession("sess-1", { sessions, now: () => at });
    expect(renewed?.expiresAt).toBe(new Date(at.getTime() + SESSION_RENEWAL_TTL_MS).toISOString());
  });

  it("fails closed and does NOT extend the session when the credential was already revoked", async () => {
    const sessions = await setup();
    const before = await sessions.find("sess-1", T0);
    const renewed = await renewSession("sess-1", {
      sessions,
      credentialActive: async () => false,
      now: () => new Date(T0.getTime() + 60_000),
    });
    expect(renewed).toBeUndefined();
    const after = await sessions.find("sess-1", T0);
    expect(after?.expiresAt).toBe(before?.expiresAt);
    expect(after?.lastActiveAt).toBe(before?.lastActiveAt);
  });

  it("observes a revocation that lands mid-renewal (between request and completion)", async () => {
    // The passkey is revoked from another device AFTER the renewal request
    // started but BEFORE the credential check resolves — the check must see
    // the revoked state and refuse the slide.
    const sessions = await setup();
    let revoked = false;
    const credentialActive = async (contractId: string) => {
      expect(contractId).toBe("CContract");
      // Simulate the revocation completing while this lookup is in flight.
      revoked = true;
      return !revoked;
    };
    const before = await sessions.find("sess-1", T0);
    const renewed = await renewSession("sess-1", {
      sessions,
      credentialActive,
      now: () => new Date(T0.getTime() + 60_000),
    });
    expect(revoked).toBe(true);
    expect(renewed).toBeUndefined();
    const after = await sessions.find("sess-1", T0);
    expect(after?.expiresAt).toBe(before?.expiresAt);
  });

  it("fails closed when the credential lookup itself errors", async () => {
    const sessions = await setup();
    const before = await sessions.find("sess-1", T0);
    const renewed = await renewSession("sess-1", {
      sessions,
      credentialActive: async () => {
        throw new Error("credential store unavailable");
      },
      now: () => new Date(T0.getTime() + 60_000),
    });
    expect(renewed).toBeUndefined();
    const after = await sessions.find("sess-1", T0);
    expect(after?.expiresAt).toBe(before?.expiresAt);
  });

  it("returns undefined for an unknown or expired session without consulting the credential", async () => {
    const sessions = await setup();
    let consulted = false;
    const credentialActive = async () => {
      consulted = true;
      return true;
    };
    const missing = await renewSession("nope", {
      sessions,
      credentialActive,
      now: () => new Date(T0.getTime() + 60_000),
    });
    expect(missing).toBeUndefined();
    expect(consulted).toBe(false);

    // An expired session is absent — same result, credential never consulted.
    const expired = await setup(
      sessionRecord({ expiresAt: new Date(T0.getTime() + 1_000).toISOString() }),
    );
    const expiredResult = await renewSession("sess-1", {
      sessions: expired,
      credentialActive,
      now: () => new Date(T0.getTime() + 60_000),
    });
    expect(expiredResult).toBeUndefined();
    expect(consulted).toBe(false);
  });

  it("returns undefined when the session is deleted between find and touch", async () => {
    const sessions = await setup();
    const at = new Date(T0.getTime() + 60_000);
    const renewed = await renewSession("sess-1", {
      sessions,
      now: () => at,
      // Force the touch to lose the race by deleting inside the credential
      // check — the session is gone before the slide is attempted.
      credentialActive: async () => {
        await sessions.delete("sess-1");
        return true;
      },
    });
    expect(renewed).toBeUndefined();
  });
});
