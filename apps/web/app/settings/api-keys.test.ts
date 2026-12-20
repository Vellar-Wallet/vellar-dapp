import { describe, expect, it } from "vitest";
import { ApiKeyAuthorizer, ApiKeyRevokedError } from "./api-keys";

describe("ApiKeyAuthorizer revocation boundary (#1001)", () => {
  it("an in-flight request authenticated before revocation completes; new requests are rejected", () => {
    const auth = new ApiKeyAuthorizer({ now: () => 1000 });

    // Request R1 authenticates — its context is the in-flight ticket.
    const inFlight = auth.authorize("key-1");

    // Revoke while R1 is still in flight.
    auth.revoke("key-1");
    expect(auth.isRevoked("key-1")).toBe(true);

    // R1 is NOT retroactively failed: its issued context remains valid.
    expect(auth.isAuthorized(inFlight)).toBe(true);

    // The boundary is at new-request time: the NEXT request with the same
    // key is rejected.
    expect(() => auth.authorize("key-1")).toThrow(ApiKeyRevokedError);
  });

  it("unrelated keys are unaffected by a revocation", () => {
    const auth = new ApiKeyAuthorizer();
    auth.revoke("key-1");
    const ctx = auth.authorize("key-2");
    expect(auth.isAuthorized(ctx)).toBe(true);
  });

  it("every authorize issues a distinct context", () => {
    const auth = new ApiKeyAuthorizer();
    const a = auth.authorize("k");
    const b = auth.authorize("k");
    expect(a).not.toBe(b);
    expect(auth.isAuthorized(a)).toBe(true);
    expect(auth.isAuthorized(b)).toBe(true);
  });
});
