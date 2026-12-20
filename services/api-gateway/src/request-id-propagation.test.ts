import { describe, expect, it } from "vitest";
import { resolveRequestId } from "./request-id-propagation";

const gen = (() => {
  let n = 0;
  return () => `gw-generated-${++n}`;
})();

describe("resolveRequestId (#983)", () => {
  it("generates a fresh id when no header is present", () => {
    const res = resolveRequestId({ generate: gen });
    expect(res.requestId).toMatch(/^gw-generated-/);
    expect(res.propagated).toBe(false);
    expect(res.clientRequestId).toBeUndefined();
  });

  it("ignores an untrusted client's x-request-id and generates its own", () => {
    const res = resolveRequestId({
      inboundRequestId: "attacker-crafted-id-123",
      trustedCaller: false,
      generate: gen,
    });
    // The client's value must NOT become the request id.
    expect(res.requestId).not.toBe("attacker-crafted-id-123");
    expect(res.requestId).toMatch(/^gw-generated-/);
    expect(res.propagated).toBe(false);
    // Kept only as a diagnostic, clearly separated.
    expect(res.clientRequestId).toBe("attacker-crafted-id-123");
  });

  it("treats a missing trustedCaller flag as untrusted", () => {
    const res = resolveRequestId({
      inboundRequestId: "some-id",
      generate: gen,
    });
    expect(res.propagated).toBe(false);
    expect(res.requestId).not.toBe("some-id");
  });

  it("propagates a well-formed id from a trusted internal caller", () => {
    const res = resolveRequestId({
      inboundRequestId: "svc-wallet-abc123",
      trustedCaller: true,
      generate: gen,
    });
    expect(res.requestId).toBe("svc-wallet-abc123");
    expect(res.propagated).toBe(true);
  });

  it("does not propagate a malformed id even from a trusted caller", () => {
    const res = resolveRequestId({
      inboundRequestId: "bad id with spaces\nand\nnewlines",
      trustedCaller: true,
      generate: gen,
    });
    expect(res.propagated).toBe(false);
    expect(res.requestId).toMatch(/^gw-generated-/);
    expect(res.clientRequestId).toBeUndefined(); // too unsafe to keep
  });

  it("rejects overlong ids from trusted callers", () => {
    const res = resolveRequestId({
      inboundRequestId: "x".repeat(200),
      trustedCaller: true,
      generate: gen,
    });
    expect(res.propagated).toBe(false);
  });
});
