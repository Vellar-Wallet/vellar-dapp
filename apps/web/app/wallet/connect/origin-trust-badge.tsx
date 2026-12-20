"use client";

// Origin trust badge for the connect flow (#992).
//
// The badge gives a quick visual signal about a connecting dApp. Trust has
// TWO independent inputs and BOTH must hold for the fully-trusted state:
//
//  - allowlisted: the origin matches the user's origin allowlist.
//  - connectionSecure: the CURRENT connection's transport security is
//    valid (TLS certificate currently valid — e.g. `window.isSecureContext`
//    plus any cert validation the platform exposes).
//
// The stale-trust hazard: trust state cached from a previous visit says
// "allowlisted", but the certificate has since expired. Rendering a
// fully-trusted badge off the cached bit alone would tell the user the
// connection is safe when it isn't — the page itself may have loaded over
// a warning the user clicked through. When allowlisted but NOT currently
// secure, the badge degrades to an explicit warning state instead.

export type OriginTrustLevel = "trusted" | "unverified-connection" | "unknown";

export interface OriginTrustBadgeProps {
  origin: string;
  /** Origin matches the allowlist (may come from cache). */
  allowlisted: boolean;
  /** Transport security is valid RIGHT NOW (fresh check, not cached). */
  connectionSecure: boolean;
}

export function trustLevelFor({
  allowlisted,
  connectionSecure,
}: Pick<OriginTrustBadgeProps, "allowlisted" | "connectionSecure">): OriginTrustLevel {
  if (!allowlisted) return "unknown";
  // Allowlisted but the current connection isn't secure: the cached trust
  // bit is not sufficient — degrade to a warning, never "trusted".
  if (!connectionSecure) return "unverified-connection";
  return "trusted";
}

const BADGE: Record<OriginTrustLevel, { label: string; className: string }> = {
  trusted: {
    label: "Trusted origin",
    className: "bg-green-100 text-green-900",
  },
  "unverified-connection": {
    label: "Allowlisted — connection not verified",
    className: "bg-amber-100 text-amber-900",
  },
  unknown: {
    label: "Unrecognized origin",
    className: "bg-neutral-200 text-neutral-800",
  },
};

export function OriginTrustBadge(props: OriginTrustBadgeProps) {
  const level = trustLevelFor(props);
  const badge = BADGE[level];
  return (
    <span
      data-testid="origin-trust-badge"
      data-trust-level={level}
      title={`Origin: ${props.origin}`}
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${badge.className}`}
    >
      {badge.label}
    </span>
  );
}
