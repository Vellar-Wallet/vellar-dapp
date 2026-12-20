import { describe, expect, it, vi } from "vitest";
import { DappRequestQueue } from "./dapp-request-queue";

function makeQueue() {
  const respond = vi.fn();
  const queue = new DappRequestQueue({ respond });
  return { queue, respond };
}

describe("dapp request queue — popup closed then new request (#991)", () => {
  it("closing the popup expires the unanswered request with an explicit error", () => {
    const { queue, respond } = makeQueue();
    const r1 = queue.enqueue({ origin: "https://app.example.com", request: { method: "sign" } });

    queue.popupClosed();

    // R1 got a deterministic resolution — not left hanging, not approvable.
    expect(respond).toHaveBeenCalledWith(r1, { status: "expired", reason: "popup_closed" });
    expect(queue.isPending(r1)).toBe(false);
  });

  it("a new different request from the same dApp queues independently after the stale one expired", () => {
    const { queue, respond } = makeQueue();
    const r1 = queue.enqueue({ origin: "https://app.example.com", request: { method: "sign" } });
    queue.popupClosed();

    // Same dApp, NEW different request.
    const r2 = queue.enqueue({
      origin: "https://app.example.com",
      request: { method: "sendPayment" },
    });

    expect(queue.isPending(r2)).toBe(true);
    expect(queue.current()?.id).toBe(r2);
    // Only R1 was expired; R2 untouched.
    expect(respond).toHaveBeenCalledTimes(1);
    expect(respond).toHaveBeenCalledWith(r1, { status: "expired", reason: "popup_closed" });
  });

  it("a stale request can never be approved after abandonment", () => {
    const { queue, respond } = makeQueue();
    const r1 = queue.enqueue({ origin: "o", request: {} });
    queue.popupClosed();
    respond.mockClear();

    // Late popup response for the expired id: permanent no-op.
    queue.respond(r1, { approved: true, result: "signed-tx" });
    expect(respond).not.toHaveBeenCalled();
    expect(queue.isPending(r1)).toBe(false);
  });

  it("superseded entries expire deterministically and can't be approved", () => {
    const { queue, respond } = makeQueue();
    const r1 = queue.enqueue({ origin: "o", request: { method: "pair" } });
    queue.supersede(r1);
    expect(respond).toHaveBeenCalledWith(r1, { status: "expired", reason: "superseded" });

    queue.respond(r1, { approved: true });
    expect(respond).toHaveBeenCalledTimes(1); // only the expire, no approve
  });

  it("a normal approve resolves the pending request", () => {
    const { queue, respond } = makeQueue();
    const r1 = queue.enqueue({ origin: "o", request: {} });
    queue.respond(r1, { approved: true, result: "tx-hash" });
    expect(respond).toHaveBeenCalledWith(r1, { status: "approved", result: "tx-hash" });
    expect(queue.isPending(r1)).toBe(false);
  });
});
