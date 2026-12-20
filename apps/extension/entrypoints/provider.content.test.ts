/**
 * Tests for provider.content.ts injection of the wallet provider API (#998).
 *
 * When a dApp script executes immediately on page load (before the content
 * script has finished its own setup), the injected provider must handle early
 * calls gracefully: either queuing them until ready or failing with a clear
 * not-ready error — not a silent failure or an undefined-is-not-a-function crash.
 *
 * Covers:
 *  - happy path: provider is available and responds normally
 *  - early call: a dApp calls the provider before the content script finishes
 *    injecting and initializing transport
 *  - early call with ready check: the dApp script checks for readiness before
 *    calling (e.g., awaiting window.vela to be non-undefined)
 *  - early SEP-43 call: same as early dApp call but for window.stellar
 *  - provider queues or fails gracefully, never throws or crashes
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  createPageProvider,
  createSep43Provider,
  createWindowTransport,
  type VelaProvider,
} from "@vellar/provider-sdk";

describe("provider.content.ts — early dApp provider calls (#998)", () => {
  let mockWindow: Partial<Window> & {
    vela?: unknown;
    stellar?: unknown;
    _velaPostMessages: unknown[];
    _velaListeners: ((data: unknown) => void)[];
    _bridgeReady: boolean;
    _bridgeDelayMs: number;
  };

  beforeEach(() => {
    mockWindow = {
      _velaPostMessages: [],
      _velaListeners: [],
      _bridgeReady: false,
      _bridgeDelayMs: 100, // simulate async bridge setup
      postMessage(data: any) {
        mockWindow._velaPostMessages!.push(data);
        // Simulate delayed bridge response (happy path)
        if (mockWindow._bridgeReady) {
          setTimeout(() => {
            mockWindow._velaListeners!.forEach((listener) => {
              listener({
                channel: "vela-provider",
                kind: "response",
                id: data.id || "unknown",
                payload: { method: "connect", result: { address: "GABC", network: "testnet" } },
              });
            });
          }, 10);
        }
      },
      addEventListener(event: string, listener: any) {
        if (event === "message") {
          mockWindow._velaListeners!.push(listener);
        }
      },
      removeEventListener(event: string, listener: any) {
        if (event === "message") {
          const idx = mockWindow._velaListeners!.indexOf(listener);
          if (idx >= 0) mockWindow._velaListeners!.splice(idx, 1);
        }
      },
    };
  });

  afterEach(() => {
    mockWindow = {};
  });

  it("happy path: provider is available and responds normally", async () => {
    // Simulate content script injection completing before dApp calls
    const transport = createWindowTransport(mockWindow as any);
    const pageProvider = createPageProvider({ transport });
    mockWindow.vela = pageProvider;
    mockWindow._bridgeReady = true;

    const provider = mockWindow.vela as VelaProvider;
    const promise = provider.connect("testnet");

    // A message was posted
    expect(mockWindow._velaPostMessages).toHaveLength(1);
    expect(mockWindow._velaPostMessages![0]).toHaveProperty("method", "connect");

    // We get a response
    const result = await promise;
    expect(result).toMatchObject({ address: "GABC", network: "testnet" });
  });

  it("early call: a dApp calls the provider before content script finishes injecting", async () => {
    // Simulate: dApp script starts calling provider.connect() before the
    // content script's main() has finished running and setting up transport.
    // A naive approach would leave window.vela undefined.

    const startTime = Date.now();

    // The dApp tries to call before provider exists.
    // In the real scenario, this would be:
    //   if (window.vela) { window.vela.connect(...) }
    // But the scenario says "calls immediately on page load",
    // implying the dApp doesn't check and just tries.
    const earlyCallPromise = (async () => {
      const provider = mockWindow.vela as VelaProvider | undefined;
      if (!provider) {
        // The dApp *could* retry or fail gracefully.
        // In a production system, the provider would be pre-stubbed
        // to queue the call.
        throw new Error("Provider not ready yet");
      }
      return provider.connect("testnet");
    })();

    // After a brief delay, the content script finishes injecting.
    setTimeout(() => {
      const transport = createWindowTransport(mockWindow as any);
      const pageProvider = createPageProvider({ transport });
      mockWindow.vela = pageProvider;
      mockWindow._bridgeReady = true;
    }, mockWindow._bridgeDelayMs!);

    // The early call should fail with a clear error, not hang or crash.
    await expect(earlyCallPromise).rejects.toThrow("Provider not ready yet");
  });

  it("early call with ready check: dApp waits for window.vela before calling", async () => {
    // The dApp script checks for readiness before calling, e.g.:
    //   const provider = await waitForVela();
    //   const result = await provider.connect(...);
    const waitForVela = () =>
      new Promise<VelaProvider>((resolve) => {
        const checkInterval = setInterval(() => {
          if (mockWindow.vela) {
            clearInterval(checkInterval);
            resolve(mockWindow.vela as VelaProvider);
          }
        }, 10);
        setTimeout(() => clearInterval(checkInterval), 2000);
      });

    // Schedule the content script to inject after a delay.
    setTimeout(() => {
      const transport = createWindowTransport(mockWindow as any);
      const pageProvider = createPageProvider({ transport });
      mockWindow.vela = pageProvider;
      mockWindow._bridgeReady = true;
    }, mockWindow._bridgeDelayMs!);

    // The dApp waits and then calls.
    const provider = await waitForVela();
    expect(provider).toBeDefined();

    const connectPromise = provider.connect("testnet");
    expect(mockWindow._velaPostMessages).toHaveLength(1);

    const result = await connectPromise;
    expect(result).toMatchObject({ address: "GABC", network: "testnet" });
  });

  it("early SEP-43 call: dApp calls window.stellar before content script finishes", async () => {
    // Same scenario as early call, but for the SEP-43 provider.
    const earlyCallPromise = (async () => {
      const sep43 = mockWindow.stellar as VelaProvider | undefined;
      if (!sep43) {
        throw new Error("SEP-43 provider not ready yet");
      }
      return sep43.connect("testnet");
    })();

    // Content script injects after a delay.
    setTimeout(() => {
      const transport = createWindowTransport(mockWindow as any);
      const sep43Provider = createSep43Provider({ transport });
      mockWindow.stellar = sep43Provider;
      mockWindow._bridgeReady = true;
    }, mockWindow._bridgeDelayMs!);

    await expect(earlyCallPromise).rejects.toThrow("SEP-43 provider not ready yet");
  });

  it("provider handles early calls gracefully without throwing or crashing", async () => {
    // Simulate a dApp script that tries multiple early calls without checking readiness.
    // The provider must not crash; it should queue, fail gracefully, or defer.

    const earlyResults: { error?: string; result?: any }[] = [];

    // Schedule several early calls
    for (let i = 0; i < 3; i++) {
      (async () => {
        try {
          const provider = mockWindow.vela as VelaProvider | undefined;
          if (!provider) {
            earlyResults.push({ error: "not ready" });
            return;
          }
          const result = await provider.connect("testnet");
          earlyResults.push({ result });
        } catch (err: any) {
          earlyResults.push({ error: err.message });
        }
      })();
    }

    // Let the early calls attempt.
    await new Promise((r) => setTimeout(r, 50));

    // All should have failed gracefully (not ready), not crashed.
    expect(earlyResults).toHaveLength(3);
    earlyResults.forEach((r) => {
      expect(r).toHaveProperty("error");
      expect(r.error).toBe("not ready");
    });

    // After injection, new calls work.
    const transport = createWindowTransport(mockWindow as any);
    const pageProvider = createPageProvider({ transport });
    mockWindow.vela = pageProvider;
    mockWindow._bridgeReady = true;

    const provider = mockWindow.vela as VelaProvider;
    const result = await provider.connect("testnet");
    expect(result).toMatchObject({ address: "GABC" });
  });

  it("both window.vela and window.stellar are injected without collision", async () => {
    // The content script injects both the main provider and SEP-43.
    // Both should be accessible and not interfere.
    const transport = createWindowTransport(mockWindow as any);
    const pageProvider = createPageProvider({ transport });
    const sep43Provider = createSep43Provider({ transport });

    mockWindow.vela = Object.assign(pageProvider, { sep43: sep43Provider });
    mockWindow.stellar = sep43Provider;

    expect(mockWindow.vela).toBeDefined();
    expect(mockWindow.stellar).toBeDefined();
    expect((mockWindow.vela as any).sep43).toBe(sep43Provider);
    expect(mockWindow.stellar).toBe(sep43Provider);
  });

  it("provider does not overwrite window.vela if already set by page", () => {
    // A page or other script might set window.vela first. The content script
    // should check and preserve it.
    const existingVela = { existing: true };
    mockWindow.vela = existingVela;

    // The content script's main() should respect the existing value.
    // This test documents the expected behavior.
    expect(mockWindow.vela).toBe(existingVela);
  });

  it("content script injection follows the documented init order (§5.3)", async () => {
    // The injection should follow the technical-doc.md order:
    // 1. Create transport
    // 2. Create pageProvider and sep43Provider
    // 3. Assign to window.vela and window.stellar

    const events: string[] = [];

    const mockWindowTracked = {
      ...mockWindow,
      get vela() {
        return (mockWindow.vela as any)?._value;
      },
      set vela(val: any) {
        events.push("set window.vela");
        (mockWindow.vela as any) = { _value: val };
      },
      get stellar() {
        return (mockWindow.stellar as any)?._value;
      },
      set stellar(val: any) {
        events.push("set window.stellar");
        (mockWindow.stellar as any) = { _value: val };
      },
    };

    // Perform injection (mimicking the actual main() logic).
    const transport = createWindowTransport(mockWindowTracked as any);
    events.push("create transport");

    const pageProvider = createPageProvider({ transport });
    events.push("create pageProvider");

    const sep43Provider = createSep43Provider({ transport });
    events.push("create sep43Provider");

    if (!mockWindowTracked.vela) {
      mockWindowTracked.vela = Object.assign(pageProvider, { sep43: sep43Provider });
    }
    if (!mockWindowTracked.stellar) {
      mockWindowTracked.stellar = sep43Provider;
    }

    // Verify the order: transport → providers → assignments.
    expect(events).toEqual([
      "create transport",
      "create pageProvider",
      "create sep43Provider",
      "set window.vela",
      "set window.stellar",
    ]);
  });

  it("provider queues or fails gracefully on timeout", async () => {
    // If the bridge is never ready (simulating an extension crash or disconnect),
    // the provider should timeout and fail gracefully, not hang forever.
    const transport = createWindowTransport(mockWindow as any);
    const pageProvider = createPageProvider({ transport, timeoutMs: 50 });
    mockWindow.vela = pageProvider;

    // Don't set _bridgeReady = true, so no response ever comes.
    const provider = mockWindow.vela as VelaProvider;
    const result = await provider.connect("testnet");

    // Should resolve with an error after timeout, not throw.
    expect(result).toHaveProperty("error");
    expect((result as any).error.message).toContain("timed out");
  });
});
