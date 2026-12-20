"use client";

// API key management with revocation boundary at new-request time (#1001).
//
// Revoking an API key must NOT retroactively fail a request that already
// passed authentication — that request is in-flight and completes on the
// auth context it was issued. The boundary is at NEW-request time: every
// `authorize` call after revocation is rejected.
//
// `ApiKeyAuthorizer` models this: `authorize` returns an auth context
// (the "in-flight request's ticket"); `revoke` flips the key's state so
// FUTURE authorize calls fail, while already-issued contexts remain valid
// for `isAuthorized` — representing the in-flight request finishing.

export class ApiKeyRevokedError extends Error {
  readonly keyId: string;
  constructor(keyId: string) {
    super(`API key ${keyId} has been revoked`);
    this.name = "ApiKeyRevokedError";
    this.keyId = keyId;
  }
}

export interface ApiKeyAuthContext {
  keyId: string;
  /** Issued-at ms — a context is valid for its request's lifetime; there
   * is deliberately no expiry check against revocation time. */
  issuedAtMs: number;
}

export interface ApiKeyAuthorizerDeps {
  now?: () => number;
}

export class ApiKeyAuthorizer {
  private readonly revoked = new Set<string>();
  private readonly contexts = new Set<ApiKeyAuthContext>();
  private readonly now: () => number;

  constructor(deps: ApiKeyAuthorizerDeps = {}) {
    this.now = deps.now ?? Date.now;
  }

  /** Authenticate a request presenting `keyId`. Throws ApiKeyRevokedError
   * for unknown-or-revoked keys — callers only reach this with a key that
   * exists, so revocation is the only failure mode modeled. */
  authorize(keyId: string): ApiKeyAuthContext {
    if (this.revoked.has(keyId)) {
      throw new ApiKeyRevokedError(keyId);
    }
    const context: ApiKeyAuthContext = { keyId, issuedAtMs: this.now() };
    this.contexts.add(context);
    return context;
  }

  /**
   * Revoke a key. Only affects FUTURE authorize() calls — contexts already
   * issued (in-flight requests) remain valid via isAuthorized().
   */
  revoke(keyId: string): void {
    this.revoked.add(keyId);
  }

  isRevoked(keyId: string): boolean {
    return this.revoked.has(keyId);
  }

  /**
   * Whether an already-issued auth context is still usable — i.e. the
   * in-flight request it belongs to may complete. Deliberately does NOT
   * re-check revocation: that would make revocation retroactive.
   */
  isAuthorized(context: ApiKeyAuthContext): boolean {
    return this.contexts.has(context);
  }
}

export interface ApiKeySummary {
  keyId: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string;
}

/** Presentational card: list keys with revoke actions. */
export function ApiKeysCard({
  keys,
  onRevoke,
}: {
  keys: readonly ApiKeySummary[];
  onRevoke: (keyId: string) => void;
}) {
  return (
    <section className="rounded-xl border p-5">
      <h2 className="text-lg font-semibold">API keys</h2>
      <ul className="mt-3 divide-y">
        {keys.map((key) => (
          <li key={key.keyId} className="flex items-center justify-between py-2">
            <span>
              <span className="block text-sm font-medium">{key.label}</span>
              <span className="block font-mono text-xs opacity-60">{key.keyId}</span>
            </span>
            <button
              type="button"
              onClick={() => onRevoke(key.keyId)}
              className="rounded border border-red-300 px-2 py-1 text-xs text-red-700"
            >
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
