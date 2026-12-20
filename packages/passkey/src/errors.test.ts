import { describe, expect, it } from "vitest";
import { isPasskeyTimeout, isUserCancellation, normalizePasskeyError, PasskeyError, toPasskeyError, PASSKEY_ERROR_MESSAGES } from "./errors";

function domException(name: string, message = "webauthn failed") {
  const err = new Error(message);
  err.name = name;
  return err;
}

describe("normalizePasskeyError", () => {
  it.each([
    ["NotAllowedError", "cancelled"],
    ["InvalidStateError", "credential-exists"],
    ["NotSupportedError", "unsupported"],
    ["SecurityError", "security"],
    ["AbortError", "aborted"],
  ] as const)("maps %s to %s", (name, code) => {
    const normalized = normalizePasskeyError(domException(name));
    expect(normalized.code).toBe(code);
    expect(normalized.cause).toBeInstanceOf(Error);
  });

  it("maps unrecognized errors to unknown and keeps the message", () => {
    const normalized = normalizePasskeyError(new Error("weird"));
    expect(normalized.code).toBe("unknown");
    expect(normalized.message).toBe("weird");
  });

  it("handles non-Error values", () => {
    const normalized = normalizePasskeyError("nope");
    expect(normalized.code).toBe("unknown");
    expect(normalized.message).toContain("unknown");
  });

  it("passes through an existing PasskeyError unchanged", () => {
    const original = new PasskeyError("security", "bad origin", undefined);
    expect(normalizePasskeyError(original)).toBe(original);
  });
});

describe("isUserCancellation", () => {
  it("is true for cancelled and aborted", () => {
    expect(isUserCancellation(domException("NotAllowedError"))).toBe(true);
    expect(isUserCancellation(domException("AbortError"))).toBe(true);
  });

  it("is false for real failures", () => {
    expect(isUserCancellation(domException("SecurityError"))).toBe(false);
    expect(isUserCancellation(new Error("network down"))).toBe(false);
  });
});

describe("toPasskeyError (issue #551)", () => {
  function domException(name: string, message = "webauthn failed") {
    const err = new Error(message);
    err.name = name;
    return err;
  }

  it("maps NotAllowedError with no authenticator to no-authenticator with distinct message", () => {
    const result = toPasskeyError(domException("NotAllowedError"), false);
    expect(result.code).toBe("no-authenticator");
    expect(result.message).toBe("No passkey authenticator is available on this device.");
  });

  it("maps NotAllowedError with authenticator available to cancelled with distinct message", () => {
    const result = toPasskeyError(domException("NotAllowedError"), true);
    expect(result.code).toBe("cancelled");
    expect(result.message).toBe("Passkey registration was cancelled.");
  });

  it("error messages differ between no-authenticator and user-cancel", () => {
    const noAuth = toPasskeyError(domException("NotAllowedError"), false);
    const cancelled = toPasskeyError(domException("NotAllowedError"), true);
    expect(noAuth.message).not.toBe(cancelled.message);
    expect(noAuth.code).not.toBe(cancelled.code);
  });

  it("maps other DOM errors to their existing codes regardless of hadAuthenticator", () => {
    expect(toPasskeyError(domException("InvalidStateError"), true).code).toBe("credential-exists");
    expect(toPasskeyError(domException("NotSupportedError"), false).code).toBe("unsupported");
    expect(toPasskeyError(domException("SecurityError"), true).code).toBe("security");
    expect(toPasskeyError(domException("AbortError"), false).code).toBe("aborted");
  });

  it("passes through an existing PasskeyError unchanged", () => {
    const original = new PasskeyError("security", "bad origin", undefined);
    expect(toPasskeyError(original, true)).toBe(original);
    expect(toPasskeyError(original, false)).toBe(original);
  });

  it("maps unknown errors to unknown", () => {
    const result = toPasskeyError(new Error("weird"), true);
    expect(result.code).toBe("unknown");
    expect(result.message).toBe("Passkey operation failed.");
  });
});

// #957: WebAuthn ceremony timeouts reject with NotAllowedError — the same
// name as an explicit user cancel — but onboarding must tell them apart.
describe("isPasskeyTimeout", () => {
  function notAllowed(message: string) {
    const err = new Error(message);
    err.name = "NotAllowedError";
    return err;
  }

  it("is true for a NotAllowedError whose message reports a timeout", () => {
    expect(isPasskeyTimeout(notAllowed("The operation timed out."))).toBe(true);
    expect(
      isPasskeyTimeout(notAllowed("The operation either timed out or was not allowed.")),
    ).toBe(true);
    expect(isPasskeyTimeout(notAllowed("Request timed out after 60000ms"))).toBe(true);
  });

  it("is false for an explicit user cancellation (NotAllowedError, no timeout wording)", () => {
    expect(isPasskeyTimeout(notAllowed("The user cancelled the request."))).toBe(false);
    expect(isPasskeyTimeout(notAllowed("The operation was aborted."))).toBe(false);
  });

  it("is false for non-NotAllowedError failures even with timeout wording", () => {
    const err = new Error("request timeout");
    err.name = "AbortError";
    expect(isPasskeyTimeout(err)).toBe(false);
    expect(isPasskeyTimeout(new Error("timed out"))).toBe(false);
  });

  it("detects the timeout through one level of error wrapping (PasskeyError / kit cause)", () => {
    // passkey-kit wraps the browser's WebAuthnError as `cause`.
    const outer = new Error("webauthn failed");
    (outer as { cause?: unknown }).cause = notAllowed("The operation timed out.");
    expect(isPasskeyTimeout(outer)).toBe(true);

    const wrapped = new PasskeyError(
      "cancelled",
      "Passkey registration was cancelled.",
      notAllowed("The operation timed out."),
    );
    expect(isPasskeyTimeout(wrapped)).toBe(true);
  });

  it("is false for non-error values", () => {
    expect(isPasskeyTimeout(null)).toBe(false);
    expect(isPasskeyTimeout("timed out")).toBe(false);
    expect(isPasskeyTimeout(undefined)).toBe(false);
  });
});
