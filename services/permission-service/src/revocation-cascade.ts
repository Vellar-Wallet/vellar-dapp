export type RevocationErrorCode =
  "GRANT_NOT_FOUND" | "GRANT_REVOKED" | "INVALID_TTL" | "INVALID_INPUT";

export class RevocationError extends Error {
  readonly code: RevocationErrorCode;

  constructor(code: RevocationErrorCode, message: string) {
    super(message);
    this.name = "RevocationError";
    this.code = code;
  }
}

export interface PermissionGrantRecord {
  readonly id: string;
  readonly origin: string;
  readonly accountId: string;
  readonly capabilities: readonly string[];
  readonly grantedAt: number;
  revokedAt?: number;
}

export interface CreateGrantInput {
  readonly id: string;
  readonly origin: string;
  readonly accountId: string;
  readonly capabilities: readonly string[];
}

export interface DerivedSessionToken {
  readonly tokenId: string;
  readonly grantId: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  revokedAt?: number;
}

export interface IssueSessionTokenOptions {
  readonly tokenId: string;
  readonly ttlMs: number;
}

export type TokenInvalidReason =
  "token_not_found" | "token_revoked" | "token_expired" | "grant_not_found" | "grant_revoked";

export type TokenValidationResult =
  | {
      readonly valid: true;
      readonly token: DerivedSessionToken;
      readonly grant: PermissionGrantRecord;
    }
  | {
      readonly valid: false;
      readonly reason: TokenInvalidReason;
    };

export interface RevocationCascadeResult {
  readonly grantId: string;
  readonly revokedAt: number;
  readonly alreadyRevoked: boolean;
  readonly invalidatedTokenIds: readonly string[];
}

export interface TokenCache {
  get(tokenId: string): DerivedSessionToken | undefined;
  set(tokenId: string, token: DerivedSessionToken): void;
  delete(tokenId: string): boolean;
  clear(): void;
}

export class InMemoryTokenCache implements TokenCache {
  private readonly entries = new Map<string, DerivedSessionToken>();

  get(tokenId: string): DerivedSessionToken | undefined {
    return this.entries.get(tokenId);
  }

  set(tokenId: string, token: DerivedSessionToken): void {
    this.entries.set(tokenId, token);
  }

  delete(tokenId: string): boolean {
    return this.entries.delete(tokenId);
  }

  clear(): void {
    this.entries.clear();
  }
}

export interface RevocationCascadeOptions {
  readonly now?: () => number;
  readonly tokenCache?: TokenCache;
}

/**
 * Manages permission grants and their derived session tokens, ensuring that
 * revoking a grant cascades immediately to invalidate and evict all derived
 * session tokens rather than leaving them usable until their independent expiry.
 */
export class RevocationCascadeManager {
  private readonly grants = new Map<string, PermissionGrantRecord>();
  private readonly tokens = new Map<string, DerivedSessionToken>();
  private readonly tokensByGrant = new Map<string, Set<string>>();
  private readonly now: () => number;
  private readonly tokenCache: TokenCache;

  constructor(options: RevocationCascadeOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.tokenCache = options.tokenCache ?? new InMemoryTokenCache();
  }

  createGrant(input: CreateGrantInput): PermissionGrantRecord {
    if (!input.id.trim() || !input.origin.trim() || !input.accountId.trim()) {
      throw new RevocationError(
        "INVALID_INPUT",
        "Grant id, origin, and accountId must be non-empty strings",
      );
    }
    if (input.capabilities.length === 0) {
      throw new RevocationError("INVALID_INPUT", "Grant must include at least one capability");
    }

    const record: PermissionGrantRecord = {
      id: input.id,
      origin: input.origin,
      accountId: input.accountId,
      capabilities: [...input.capabilities],
      grantedAt: this.now(),
    };
    this.grants.set(record.id, record);
    return record;
  }

  getGrant(grantId: string): PermissionGrantRecord | undefined {
    return this.grants.get(grantId);
  }

  issueSessionToken(grantId: string, options: IssueSessionTokenOptions): DerivedSessionToken {
    if (!options.tokenId.trim()) {
      throw new RevocationError("INVALID_INPUT", "tokenId must be a non-empty string");
    }
    if (!Number.isFinite(options.ttlMs) || options.ttlMs <= 0) {
      throw new RevocationError("INVALID_TTL", "ttlMs must be a positive finite number");
    }

    const grant = this.grants.get(grantId);
    if (!grant) {
      throw new RevocationError("GRANT_NOT_FOUND", `Permission grant not found: ${grantId}`);
    }
    if (grant.revokedAt !== undefined) {
      throw new RevocationError(
        "GRANT_REVOKED",
        `Cannot issue session token for revoked grant: ${grantId}`,
      );
    }

    const issuedAt = this.now();
    const token: DerivedSessionToken = {
      tokenId: options.tokenId,
      grantId,
      issuedAt,
      expiresAt: issuedAt + options.ttlMs,
    };

    this.tokens.set(token.tokenId, token);
    let grantTokens = this.tokensByGrant.get(grantId);
    if (!grantTokens) {
      grantTokens = new Set<string>();
      this.tokensByGrant.set(grantId, grantTokens);
    }
    grantTokens.add(token.tokenId);
    this.tokenCache.set(token.tokenId, token);

    return token;
  }

  revokeGrant(grantId: string): RevocationCascadeResult {
    const grant = this.grants.get(grantId);
    if (!grant) {
      throw new RevocationError("GRANT_NOT_FOUND", `Permission grant not found: ${grantId}`);
    }

    if (grant.revokedAt !== undefined) {
      return {
        grantId,
        revokedAt: grant.revokedAt,
        alreadyRevoked: true,
        invalidatedTokenIds: [],
      };
    }

    const revokedAt = this.now();
    grant.revokedAt = revokedAt;

    const invalidatedTokenIds: string[] = [];
    const derivedTokenIds = this.tokensByGrant.get(grantId);
    if (derivedTokenIds) {
      for (const tokenId of derivedTokenIds) {
        const token = this.tokens.get(tokenId);
        if (token && token.revokedAt === undefined) {
          token.revokedAt = revokedAt;
          invalidatedTokenIds.push(tokenId);
        }
        this.tokenCache.delete(tokenId);
      }
    }

    return {
      grantId,
      revokedAt,
      alreadyRevoked: false,
      invalidatedTokenIds,
    };
  }

  validateSessionToken(tokenId: string): TokenValidationResult {
    const token = this.tokenCache.get(tokenId) ?? this.tokens.get(tokenId);
    if (!token) {
      return { valid: false, reason: "token_not_found" };
    }

    if (token.revokedAt !== undefined) {
      return { valid: false, reason: "token_revoked" };
    }

    if (this.now() >= token.expiresAt) {
      this.tokenCache.delete(tokenId);
      return { valid: false, reason: "token_expired" };
    }

    const grant = this.grants.get(token.grantId);
    if (!grant) {
      this.tokenCache.delete(tokenId);
      return { valid: false, reason: "grant_not_found" };
    }

    if (grant.revokedAt !== undefined) {
      this.tokenCache.delete(tokenId);
      return { valid: false, reason: "grant_revoked" };
    }

    return { valid: true, token, grant };
  }

  getDerivedTokens(grantId: string): readonly DerivedSessionToken[] {
    const tokenIds = this.tokensByGrant.get(grantId);
    if (!tokenIds) {
      return [];
    }
    const result: DerivedSessionToken[] = [];
    for (const tokenId of tokenIds) {
      const token = this.tokens.get(tokenId);
      if (token) {
        result.push(token);
      }
    }
    return result;
  }
}
