// Outbound webhook dispatch for wallet events (#978).
//
// Integrators configure endpoints that receive wallet-event webhooks. Some
// endpoints return HTTP 200 with an application-level failure body (e.g.
// `{"status":"error"}`) due to their own bugs or conventions. This module
// documents and implements the dispatch contract:
//
//  - SUCCESS/RETRY is decided by HTTP STATUS ALONE. A 2xx is delivered —
//    period. The response body is never inspected: we cannot know an
//    integrator's body schema, and guessing would both mask real failures
//    (a body that says "error" for a benign reason) and invent failures
//    (a body convention we didn't anticipate).
//  - Non-2xx and network errors are failures, eligible for retry per the
//    caller's policy.
//
// If an integrator needs application-level ack semantics they must use a
// non-2xx status — that is the documented contract.

export interface WebhookDelivery {
  /** HTTP status code, or undefined for network-level failure. */
  status?: number;
  /** Whether the request completed (any HTTP response received). */
  delivered: boolean;
}

export type WebhookOutcome =
  | { status: "delivered"; httpStatus: number }
  | { status: "failed"; httpStatus?: number; error?: string; retryable: boolean };

/** Statuses worth retrying: 429 and 5xx are transient; other 4xx are the
 * integrator's permanent answer and retrying won't help. */
export function isRetryableStatus(httpStatus: number | undefined): boolean {
  if (httpStatus === undefined) return true; // network failure
  return httpStatus === 429 || httpStatus >= 500;
}

/**
 * Classify a completed HTTP exchange. Body content is deliberately ignored —
 * see the module comment: 200 + `{"status":"error"}` is DELIVERED, because
 * the contract is status-based. This is documented, tested behavior, not an
 * oversight.
 */
export function classifyWebhookResponse(delivery: WebhookDelivery): WebhookOutcome {
  if (!delivery.delivered || delivery.status === undefined) {
    return { status: "failed", retryable: true };
  }
  const ok = delivery.status >= 200 && delivery.status < 300;
  if (ok) {
    return { status: "delivered", httpStatus: delivery.status };
  }
  return {
    status: "failed",
    httpStatus: delivery.status,
    retryable: isRetryableStatus(delivery.status),
  };
}

/** Minimal fetch seam so tests don't need a real HTTP server. */
export type WebhookFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number }>;

/**
 * POST `payload` (JSON-stringified) to `url` and classify the outcome.
 * Network errors surface as retryable failures; HTTP responses are judged
 * on status alone.
 */
export async function dispatchWebhook(
  url: string,
  payload: unknown,
  fetchImpl: WebhookFetch = fetch as unknown as WebhookFetch,
): Promise<WebhookOutcome> {
  let response: { status: number };
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    return {
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
      retryable: true,
    };
  }
  return classifyWebhookResponse({ status: response.status, delivered: true });
}
