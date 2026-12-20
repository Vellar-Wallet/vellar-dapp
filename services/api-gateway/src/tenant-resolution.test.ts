import { describe, expect, it } from "vitest";
import { resolveTenant } from "./tenant-resolution";

// Tenant confusion: when the header-supplied tenant and the credential-
// embedded tenant (JWT claim / session token) disagree, the request must be
// REJECTED — never silently resolved to one source, which would let a caller
// attribute its traffic to a tenant it doesn't belong to.

describe("resolveTenant", () => {
  it("rejects when the header tenant and the token tenant disagree", () => {
    const res = resolveTenant({ headerTenantId: "tenant-a", tokenTenantId: "tenant-b" });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("conflicting_tenant_identity");
      expect(res.message).toMatch(/does not match/);
    }
  });

  it("accepts when both sources name the SAME tenant", () => {
    expect(resolveTenant({ headerTenantId: "tenant-a", tokenTenantId: "tenant-a" })).toEqual({
      ok: true,
      tenantId: "tenant-a",
    });
  });

  it("accepts a request carrying only one tenant source", () => {
    expect(resolveTenant({ headerTenantId: "tenant-a" })).toEqual({
      ok: true,
      tenantId: "tenant-a",
    });
    expect(resolveTenant({ tokenTenantId: "tenant-b" })).toEqual({
      ok: true,
      tenantId: "tenant-b",
    });
  });

  it("resolves an unscoped request when neither source is present", () => {
    expect(resolveTenant({})).toEqual({ ok: true, tenantId: undefined });
  });

  it("treats blank/whitespace identifiers as absent rather than conflicting", () => {
    expect(resolveTenant({ headerTenantId: "  ", tokenTenantId: "tenant-a" })).toEqual({
      ok: true,
      tenantId: "tenant-a",
    });
    expect(resolveTenant({ headerTenantId: "tenant-a", tokenTenantId: "" })).toEqual({
      ok: true,
      tenantId: "tenant-a",
    });
  });

  it("does not let surrounding whitespace fabricate a conflict", () => {
    expect(resolveTenant({ headerTenantId: " tenant-a ", tokenTenantId: "tenant-a" })).toEqual({
      ok: true,
      tenantId: "tenant-a",
    });
  });
});
