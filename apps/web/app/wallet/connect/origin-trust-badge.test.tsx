import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OriginTrustBadge, trustLevelFor } from "./origin-trust-badge";

describe("trustLevelFor (#992)", () => {
  it("allowlisted + secure connection ⇒ trusted", () => {
    expect(trustLevelFor({ allowlisted: true, connectionSecure: true })).toBe("trusted");
  });

  it("allowlisted but expired/invalid TLS ⇒ degraded, never trusted", () => {
    // The stale-cache case: allowlist bit says trusted, current connection
    // security says the cert is bad. Trust must NOT be displayed.
    expect(trustLevelFor({ allowlisted: true, connectionSecure: false })).toBe(
      "unverified-connection",
    );
  });

  it("not allowlisted ⇒ unknown regardless of connection security", () => {
    expect(trustLevelFor({ allowlisted: false, connectionSecure: true })).toBe("unknown");
    expect(trustLevelFor({ allowlisted: false, connectionSecure: false })).toBe("unknown");
  });
});

describe("OriginTrustBadge", () => {
  it("renders the trusted badge for a secure allowlisted origin", () => {
    render(
      <OriginTrustBadge
        origin="https://app.example.com"
        allowlisted
        connectionSecure
      />,
    );
    const badge = screen.getByTestId("origin-trust-badge");
    expect(badge.getAttribute("data-trust-level")).toBe("trusted");
    expect(badge.textContent).toContain("Trusted origin");
  });

  it("renders a warning badge — not trusted — for an allowlisted origin with expired cert", () => {
    render(
      <OriginTrustBadge
        origin="https://app.example.com"
        allowlisted
        connectionSecure={false}
      />,
    );
    const badge = screen.getByTestId("origin-trust-badge");
    expect(badge.getAttribute("data-trust-level")).toBe("unverified-connection");
    expect(badge.textContent).not.toContain("Trusted origin");
    expect(badge.textContent).toContain("not verified");
  });

  it("renders the unknown badge for a non-allowlisted origin", () => {
    render(
      <OriginTrustBadge origin="https://evil.example.com" allowlisted={false} connectionSecure />,
    );
    expect(screen.getByTestId("origin-trust-badge").getAttribute("data-trust-level")).toBe(
      "unknown",
    );
  });
});
