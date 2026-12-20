import { describe, expect, it, vi } from "vitest";
import {
  classifyWebhookResponse,
  dispatchWebhook,
  isRetryableStatus,
} from "./webhook-dispatch";

describe("classifyWebhookResponse (#978)", () => {
  it("treats any 2xx as delivered — the body is never inspected", () => {
    // The ambiguous case: HTTP 200 with an application-level failure body.
    // The dispatch contract is status-based, so this is DELIVERED. An
    // integrator that wants failure semantics must return non-2xx.
    expect(classifyWebhookResponse({ status: 200, delivered: true })).toEqual({
      status: "delivered",
      httpStatus: 200,
    });
    expect(classifyWebhookResponse({ status: 204, delivered: true })).toEqual({
      status: "delivered",
      httpStatus: 204,
    });
  });

  it("classifies non-2xx by retryability", () => {
    expect(classifyWebhookResponse({ status: 500, delivered: true })).toMatchObject({
      status: "failed",
      retryable: true,
    });
    expect(classifyWebhookResponse({ status: 429, delivered: true })).toMatchObject({
      status: "failed",
      retryable: true,
    });
    expect(classifyWebhookResponse({ status: 400, delivered: true })).toMatchObject({
      status: "failed",
      retryable: false,
    });
    expect(classifyWebhookResponse({ status: 404, delivered: true })).toMatchObject({
      status: "failed",
      retryable: false,
    });
  });

  it("network-level failure is retryable", () => {
    expect(classifyWebhookResponse({ delivered: false })).toMatchObject({
      status: "failed",
      retryable: true,
    });
  });
});

describe("isRetryableStatus", () => {
  it("retries 429, 5xx and network failure; not other 4xx", () => {
    expect(isRetryableStatus(undefined)).toBe(true);
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
    expect(isRetryableStatus(400)).toBe(false);
    expect(isRetryableStatus(401)).toBe(false);
    expect(isRetryableStatus(200)).toBe(false);
  });
});

describe("dispatchWebhook", () => {
  it("POSTs JSON and reports delivered on 200 regardless of body", async () => {
    const fetchImpl = vi.fn(async () => ({ status: 200 }));
    const outcome = await dispatchWebhook("https://hook.example.com/x", { a: 1 }, fetchImpl);
    expect(outcome).toEqual({ status: "delivered", httpStatus: 200 });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://hook.example.com/x",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ a: 1 }),
      }),
    );
  });

  it("returns a retryable failure when fetch throws", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const outcome = await dispatchWebhook("https://hook.example.com/x", {}, fetchImpl);
    expect(outcome).toMatchObject({ status: "failed", retryable: true, error: "ECONNREFUSED" });
  });
});
