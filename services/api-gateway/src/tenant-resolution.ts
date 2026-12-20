// Tenant resolution for incoming gateway requests (#259 rate limiting;
// tenant-confusion hardening): a request can assert its tenant through more
// than one channel — an explicit header AND a credential embedded in a
// verified token (JWT claim, session token). When two sources DISAGREE the
// request is a tenant-confusion vector: silently preferring one source lets a
// caller bill its traffic to a victim's bucket (or vice versa). The resolver
// therefore rejects conflicts outright and only returns a tenant id when all
// present sources agree.

export type TenantResolution =
  | { ok: true; tenantId: string | undefined }
  | { ok: false; code: "conflicting_tenant_identity"; message: string };

export interface TenantResolutionInput {
  /** Tenant id from the explicit request header (e.g. x-tenant-id). */
  headerTenantId?: string;
  /** Tenant id asserted by a verified credential — a JWT `tenant`/`tid`
   * claim, or the session token's bound tenant (e.g. x-session-id). Only
   * pass a value that has ALREADY been authenticated upstream; this module
   * compares sources, it does not verify tokens. */
  tokenTenantId?: string;
}

function normalize(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** Resolve the request's tenant across header and credential sources.
 *  - no source            → ok, tenantId undefined (unscoped request)
 *  - one source           → ok, that tenant
 *  - both, and they agree → ok, that tenant
 *  - both, and they differ → rejected: conflicting_tenant_identity */
export function resolveTenant(input: TenantResolutionInput): TenantResolution {
  const headerTenantId = normalize(input.headerTenantId);
  const tokenTenantId = normalize(input.tokenTenantId);

  if (headerTenantId && tokenTenantId && headerTenantId !== tokenTenantId) {
    return {
      ok: false,
      code: "conflicting_tenant_identity",
      message:
        "The tenant identifier in the request header does not match the tenant " +
        "asserted by the request credential; refusing to resolve a tenant.",
    };
  }

  return { ok: true, tenantId: headerTenantId ?? tokenTenantId };
}
