import { describe, expect, it } from "vitest";
import { createSessionBridge, SessionBridgeNotReadyError } from "./session-bridge";

// MV3 cold start: the background worker wakes with empty in-memory state and
// must rehydrate from storage. A dApp request arriving in that window is
// QUEUED behind the restore — it must never run against half-initialized
// state, and concurrent arrivals share a single restore.

interface FakeState {
  pairedWallet?: string;
}

/** A restore() the test resolves manually, to hold the cold-start window open. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("createSessionBridge", () => {
  it("serves requests once rehydrated", async () => {
    const bridge = createSessionBridge(async (): Promise<FakeState> => ({
      pairedWallet: "G-wallet",
    }));
    const seen = await bridge.withState((s) => s.pairedWallet);
    expect(seen).toBe("G-wallet");
    expect(bridge.isReady()).toBe(true);
  });

  it("queues a request that arrives during cold start until the restore resolves", async () => {
    const gate = deferred<FakeState>();
    const bridge = createSessionBridge(() => gate.promise);
    const order: string[] = [];

    // The dApp request lands while the worker is still rehydrating.
    const pending = bridge.withState((s) => {
      order.push("request-served");
      return s;
    });
    // Restore is still in flight: the request must NOT have run yet.
    await Promise.resolve();
    expect(order).toEqual([]);
    expect(bridge.isReady()).toBe(false);

    gate.resolve({ pairedWallet: "G-wallet" });
    const state = await pending;
    expect(order).toEqual(["request-served"]);
    expect(state.pairedWallet).toBe("G-wallet");
  });

  it("shares ONE restore across concurrent cold-start requests", async () => {
    const gate = deferred<FakeState>();
    let restores = 0;
    const bridge = createSessionBridge(() => {
      restores++;
      return gate.promise;
    });

    const reqs = [
      bridge.withState((s) => s),
      bridge.withState((s) => s),
      bridge.withState((s) => s),
    ];
    gate.resolve({ pairedWallet: "G-wallet" });
    await Promise.all(reqs);
    expect(restores).toBe(1);
  });

  it("never exposes half-initialized state via state()", async () => {
    const gate = deferred<FakeState>();
    const bridge = createSessionBridge(() => gate.promise);
    expect(() => bridge.state()).toThrow(SessionBridgeNotReadyError);
    void bridge.ensureReady();
    // Even with a restore in flight, state() refuses rather than returning
    // an empty/partial object a request could be routed against.
    expect(() => bridge.state()).toThrow(SessionBridgeNotReadyError);
    gate.resolve({});
    await bridge.ensureReady();
    expect(bridge.state()).toEqual({});
  });

  it("propagates a restore failure to queued requests and retries on the next call", async () => {
    let calls = 0;
    const bridge = createSessionBridge(async (): Promise<FakeState> => {
      calls++;
      if (calls === 1) throw new Error("storage unavailable");
      return { pairedWallet: "G-wallet" };
    });

    await expect(bridge.withState((s) => s)).rejects.toThrow("storage unavailable");
    expect(bridge.isReady()).toBe(false);

    // The bridge is not wedged: the next request retries the restore.
    const state = await bridge.withState((s) => s);
    expect(state.pairedWallet).toBe("G-wallet");
    expect(calls).toBe(2);
  });
});
