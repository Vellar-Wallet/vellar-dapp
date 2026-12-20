import { describe, expect, it } from "vitest";
import {
  isOriginAllowed,
  matchesOriginAllowlistEntry,
  parseOrigin,
  parseOriginPattern,
} from "./origin-allowlist";

describe("parseOrigin", () => {
  it("parses scheme, host and effective port", () => {
    expect(parseOrigin("https://app.example.com")).toEqual({
      scheme: "https",
      host: "app.example.com",
      port: "443",
      explicitPort: false,
    });
    expect(parseOrigin("https://app.example.com:8443")).toMatchObject({
      port: "8443",
      explicitPort: true,
    });
  });

  it("rejects non-origins fail-closed", () => {
    expect(parseOrigin("not a url")).toBeUndefined();
    expect(parseOrigin("app.example.com")).toBeUndefined(); // no scheme
    expect(parseOrigin("https://user@app.example.com")).toBeUndefined(); // creds
    expect(parseOrigin("https://app.example.com/path")).toBeUndefined(); // not an origin
  });
});

describe("wildcard subdomain patterns vs ports (#972)", () => {
  const pattern = "https://*.example.com";

  it("matches a subdomain on the default port", () => {
    expect(matchesOriginAllowlistEntry(pattern, "https://app.example.com")).toBe(true);
  });

  it("rejects the same hostname on an unusual port", () => {
    // Same host, different origin: scheme+host+port must all agree.
    expect(matchesOriginAllowlistEntry(pattern, "https://app.example.com:8443")).toBe(false);
    expect(matchesOriginAllowlistEntry(pattern, "https://app.example.com:444")).toBe(false);
  });

  it("treats an explicit default port as still the default", () => {
    // URL normalization drops :443, so this is identical to no port.
    expect(matchesOriginAllowlistEntry(pattern, "https://app.example.com:443")).toBe(true);
  });

  it("does not match the apex or a deeper subdomain through one wildcard", () => {
    expect(matchesOriginAllowlistEntry(pattern, "https://example.com")).toBe(false);
    // `*` cannot cross a DNS label boundary.
    expect(matchesOriginAllowlistEntry(pattern, "https://a.b.example.com")).toBe(false);
  });

  it("does not match a different scheme", () => {
    expect(matchesOriginAllowlistEntry(pattern, "http://app.example.com")).toBe(false);
  });

  it("matches when the pattern itself pins the unusual port", () => {
    const devPattern = "https://*.example.com:8443";
    expect(matchesOriginAllowlistEntry(devPattern, "https://app.example.com:8443")).toBe(true);
    expect(matchesOriginAllowlistEntry(devPattern, "https://app.example.com")).toBe(false);
    expect(matchesOriginAllowlistEntry(devPattern, "https://app.example.com:9443")).toBe(false);
  });

  it("supports an explicit any-port wildcard", () => {
    const anyPort = "https://*.example.com:*";
    expect(matchesOriginAllowlistEntry(anyPort, "https://app.example.com:8443")).toBe(true);
    expect(matchesOriginAllowlistEntry(anyPort, "https://app.example.com")).toBe(true);
  });

  it("scheme-less patterns match any scheme but still enforce the port rule", () => {
    const hostOnly = "*.example.com";
    expect(matchesOriginAllowlistEntry(hostOnly, "https://app.example.com")).toBe(true);
    expect(matchesOriginAllowlistEntry(hostOnly, "http://app.example.com")).toBe(true);
    // http default is 80 — still a default port, so it matches too.
    expect(matchesOriginAllowlistEntry(hostOnly, "https://app.example.com:8443")).toBe(false);
    expect(matchesOriginAllowlistEntry(hostOnly, "http://app.example.com:8080")).toBe(false);
  });

  it("does not match look-alike hosts", () => {
    expect(matchesOriginAllowlistEntry(pattern, "https://app.example.com.evil.com")).toBe(false);
    expect(matchesOriginAllowlistEntry(pattern, "https://notexample.com")).toBe(false);
    expect(matchesOriginAllowlistEntry(pattern, "https://example.com.attacker.io")).toBe(false);
  });
});

describe("isOriginAllowed", () => {
  it("returns true when any pattern matches", () => {
    const patterns = ["https://*.example.com", "http://localhost:3000"];
    expect(isOriginAllowed(patterns, "https://app.example.com")).toBe(true);
    expect(isOriginAllowed(patterns, "http://localhost:3000")).toBe(true);
    expect(isOriginAllowed(patterns, "https://app.example.com:8443")).toBe(false);
    expect(isOriginAllowed(patterns, "http://localhost:3001")).toBe(false);
  });

  it("empty allowlist allows nothing", () => {
    expect(isOriginAllowed([], "https://app.example.com")).toBe(false);
  });
});

describe("parseOriginPattern", () => {
  it("parses scheme, host pattern and port", () => {
    expect(parseOriginPattern("HTTPS://*.Example.COM:8443")).toEqual({
      scheme: "https",
      hostPattern: "*.example.com",
      port: "8443",
    });
    expect(parseOriginPattern("*.example.com")).toEqual({
      scheme: undefined,
      hostPattern: "*.example.com",
      port: undefined,
    });
  });

  it("rejects malformed patterns", () => {
    expect(parseOriginPattern("")).toBeUndefined();
    expect(parseOriginPattern("   ")).toBeUndefined();
    expect(parseOriginPattern("https://")).toBeUndefined();
    expect(parseOriginPattern("https://example.com:")).toBeUndefined();
  });
});
