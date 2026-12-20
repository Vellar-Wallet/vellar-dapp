// Inbound request-id handling (#983).
//
// The gateway generates a request id for tracing. An inbound
// `x-request-id` header can come from two very different places:
//
//  - an INTERNAL caller (another service in the mesh) legitimately
//    propagating the id it was given — safe to continue the trace;
//  - an EXTERNAL client — untrusted. A malicious client could inject a
//    crafted id to poison log correlation, collide with another request's
//    trace, or smuggle control characters into log pipelines.
//
// The rule: an external client's `x-request-id` is NEVER trusted — the
// gateway always generates its own id. The client-supplied value is kept
// separately (as `clientRequestId`) for diagnostics only; it never becomes
// the request's id. Internal propagation requires the caller to be
// authenticated as internal (the `trustedCaller` flag — in production set
// from mTLS/service identity, not from any header the client controls).

export const REQUEST_ID_HEADER = "x-request-id";

export interface RequestIdResolution {
  /** The id this request will actually use — always gateway-generated for
   * untrusted callers. */
  requestId: string;
  /** The client-supplied x-request-id, preserved for diagnostics only.
   * Undefined when absent or when it failed validation. */
  clientRequestId?: string;
  /** True when the inbound id was propagated (trusted internal caller). */
  propagated: boolean;
}

/** Conservative shape for a propagatable id: printable, bounded, no
 * whitespace/control characters that could break log formats. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export interface ResolveRequestIdInput {
  /** Raw inbound x-request-id header value, if any. */
  inboundRequestId?: string;
  /** True only when the caller authenticated as an internal service. */
  trustedCaller?: boolean;
  /** Id generator (injectable for tests). */
  generate?: () => string;
}

const defaultGenerate = () => crypto.randomUUID();

export function resolveRequestId(input: ResolveRequestIdInput): RequestIdResolution {
  const generate = input.generate ?? defaultGenerate;
  const inbound = input.inboundRequestId?.trim();

  // An internal caller's well-formed id continues the distributed trace.
  if (input.trustedCaller && inbound && SAFE_REQUEST_ID.test(inbound)) {
    return { requestId: inbound, clientRequestId: inbound, propagated: true };
  }

  // Untrusted (or malformed) inbound id: generate fresh. Keep a sanitized
  // copy for diagnostics — truncated and only if it looks harmless.
  const clientRequestId =
    inbound && SAFE_REQUEST_ID.test(inbound) ? inbound : undefined;
  return { requestId: generate(), clientRequestId, propagated: false };
}
