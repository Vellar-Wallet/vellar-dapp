import type { SessionRecord, SessionRepository } from "./repository";

// Session renewal (technical-doc.md §5.1; security-audit.md RA-3/M1): every
// authorized use of a session capability SLIDES it forward — lastActiveAt and
// expiresAt move to now+TTL. The renewal path must fail closed: if the passkey
// credential backing the session's account was revoked (e.g. from another
// device) in the window between the renewal request arriving and the slide
// completing, the session MUST NOT be extended — a session whose
// authenticating credential no longer exists has no authority to renew.
//
// Ordering matters: the session is resolved first (an absent/expired session
// is indistinguishable from a bogus id), then the credential is re-checked as
// late as possible before the touch, so a revocation that lands mid-request
// is observed. The credential lookup is an injected seam — wallet-service has
// no passkey revocation store today; callers that have one wire it via
// WalletServiceDeps.credentialActive. When no lookup is wired the check is
// skipped (the pre-existing behavior for deployments without revocation
// tracking).

export const SESSION_RENEWAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionRenewalDeps {
  sessions: SessionRepository;
  /** Returns true while the passkey credential authenticating `contractId`'s
   * account is still active. Consulted at renewal time; a throw is treated as
   * inactive (fail closed). */
  credentialActive?: (contractId: string) => Promise<boolean>;
  now?: () => Date;
  ttlMs?: number;
}

/** Resolve a live session by bearer id and slide it forward. Returns the
 * renewed record, or undefined when the session is absent/expired OR the
 * backing credential is no longer active — in which case the session is left
 * untouched (never extended). */
export async function renewSession(
  sessionId: string,
  deps: SessionRenewalDeps,
): Promise<SessionRecord | undefined> {
  const at = (deps.now ?? (() => new Date()))();
  const session = await deps.sessions.find(sessionId, at);
  if (!session) return undefined;

  if (deps.credentialActive) {
    let active = false;
    try {
      active = await deps.credentialActive(session.contractId);
    } catch {
      active = false; // fail closed: an unverifiable credential cannot renew
    }
    if (!active) return undefined;
  }

  const expiresAt = new Date(at.getTime() + (deps.ttlMs ?? SESSION_RENEWAL_TTL_MS));
  const slid = await deps.sessions.touch(sessionId, at, expiresAt);
  if (!slid) return undefined;
  return {
    ...session,
    lastActiveAt: at.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
}
