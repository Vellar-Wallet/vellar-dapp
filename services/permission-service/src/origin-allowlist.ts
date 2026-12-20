// Origin allowlist matching with port awareness (#972).
//
// The permission service's origin patterns are matched against the full
// Origin header, which is scheme + host + port TOGETHER — browser origin
// equality is never hostname alone. A wildcard subdomain pattern like
// `https://*.example.com` must therefore NOT match
// `https://app.example.com:8443`: same hostname, different origin.
//
// This module parses both sides into parts and applies three rules:
//
//  - Host: `*` in the pattern's host matches a single DNS label (no dots),
//    so `*.example.com` matches `app.example.com` and `a.b.example.com`
//    does NOT match (the wildcard cannot cross a label boundary). A bare
//    `*.` prefix is the subdomain wildcard; `example.com` matches only the
//    apex.
//  - Scheme: a pattern without `scheme://` matches any scheme.
//  - Port: a pattern without an explicit port matches only origins whose
//    EFFECTIVE port is the scheme's default (explicit `:443` on https is
//    still the default; `:8443` is not). A pattern may pin a port
//    (`:8443`) or wildcard it (`:*`).
//
// Invalid origins (unparseable) never match — fail closed.

export interface ParsedOrigin {
  /** Lowercased scheme without the colon, e.g. "https". */
  scheme: string;
  /** Lowercased hostname, no port, no trailing dot. */
  host: string;
  /** Effective port as a string — the explicit port, or the scheme default. */
  port: string;
  /** True when the origin carried an explicit `:port`. */
  explicitPort: boolean;
}

const DEFAULT_PORTS: Record<string, string> = {
  "http:": "80",
  "https:": "443",
  "ws:": "80",
  "wss:": "443",
};

/** Parse an Origin header value. Returns undefined for anything that is not
 * a valid origin (fail closed — callers treat undefined as "no match"). */
export function parseOrigin(origin: string): ParsedOrigin | undefined {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return undefined;
  }
  // `new URL` accepts paths/query/credentials; an Origin never has them.
  // Require the serialized form to be exactly scheme://host[:port].
  const rest = origin.slice(url.protocol.length + 3);
  const authority = rest.split(/[/?#]/)[0] ?? "";
  if (authority === "" || authority.includes("@") || rest !== authority) {
    return undefined;
  }
  const port = url.port || DEFAULT_PORTS[url.protocol] || "";
  return {
    scheme: url.protocol.replace(/:$/, "").toLowerCase(),
    host: url.hostname.toLowerCase().replace(/\.$/, ""),
    port,
    explicitPort: url.port !== "",
  };
}

interface ParsedPattern {
  scheme?: string;
  /** Host pattern; `*` matches within a single DNS label only. */
  hostPattern: string;
  /** undefined = require the scheme default port; "*" = any port. */
  port?: string;
}

/** Parse an allowlist pattern like `https://*.example.com`,
 * `https://*.example.com:8443`, or `*.example.com`. Returns undefined for
 * patterns that cannot describe an origin. */
export function parseOriginPattern(pattern: string): ParsedPattern | undefined {
  const trimmed = pattern.trim().toLowerCase();
  if (trimmed === "") return undefined;

  let rest = trimmed;
  let scheme: string | undefined;
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//.exec(rest);
  if (schemeMatch) {
    scheme = schemeMatch[1];
    rest = rest.slice(schemeMatch[0].length);
  }

  // Split host and optional port on the LAST colon (IPv6 literals are not
  // supported in patterns — origins here are DNS names).
  let hostPattern = rest;
  let port: string | undefined;
  const colon = rest.lastIndexOf(":");
  if (colon !== -1) {
    hostPattern = rest.slice(0, colon);
    port = rest.slice(colon + 1);
    if (port === "") return undefined;
  }
  hostPattern = hostPattern.replace(/\.$/, "");
  if (hostPattern === "") return undefined;

  return { scheme, hostPattern, port };
}

/** `*` matches any run of characters that are not `.`, so a wildcard can
 * never cross a DNS label boundary. All other chars are literal. */
function hostPatternMatches(pattern: string, host: string): boolean {
  const escaped = pattern
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[^.]*");
  return new RegExp(`^${escaped}$`).test(host);
}

/**
 * Does `origin` satisfy `pattern`? Both the wildcard-subdomain host match
 * AND the port rule must hold — hostname equality alone is never enough.
 */
export function matchesOriginAllowlistEntry(pattern: string, origin: string): boolean {
  const parsedPattern = parseOriginPattern(pattern);
  const parsedOrigin = parseOrigin(origin);
  if (!parsedPattern || !parsedOrigin) return false;

  if (parsedPattern.scheme !== undefined && parsedPattern.scheme !== parsedOrigin.scheme) {
    return false;
  }
  if (!hostPatternMatches(parsedPattern.hostPattern, parsedOrigin.host)) {
    return false;
  }

  if (parsedPattern.port === "*") {
    return true; // explicit any-port wildcard
  }
  if (parsedPattern.port !== undefined) {
    return parsedPattern.port === parsedOrigin.port;
  }
  // No port in the pattern: the origin must be on its scheme's default port.
  // An explicit ":443" on https still counts as default (URL normalizes it
  // away anyway); ":8443" does not.
  const schemeDefault = DEFAULT_PORTS[`${parsedOrigin.scheme}:`];
  return parsedOrigin.port === (schemeDefault ?? parsedOrigin.port);
}

/**
 * Does `origin` match ANY pattern in the allowlist? Empty allowlist ⇒ false.
 */
export function isOriginAllowed(patterns: readonly string[], origin: string): boolean {
  return patterns.some((pattern) => matchesOriginAllowlistEntry(pattern, origin));
}
