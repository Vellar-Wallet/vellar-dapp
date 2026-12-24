import { describe, expect, it } from "vitest";
import {
  CONNECT_GRANT_CAPABILITIES,
  hasCapability,
  type Capability,
  type PermissionGrant,
} from "@vellar/provider-sdk";
import {
  computeEffectivePermissionScope,
  hasEffectiveCapability,
  type GrantMergePolicy,
} from "./grant-scope-intersection";
import { OriginPermissionCache } from "./origin-permission-cache";

const ORIGIN = "https://app.example";
const OTHER_ORIGIN = "https://other.example";
const ACCOUNT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
const OTHER_ACCOUNT = "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB2A4";
const NETWORK = "testnet" as const;

function makeGrant(
  capabilities: Capability[],
  overrides: Partial<PermissionGrant> = {},
): PermissionGrant {
  return {
    origin: ORIGIN,
    accountId: ACCOUNT,
    network: NETWORK,
    capabilities,
    grantedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("computeEffectivePermissionScope — overlapping grants to the same origin (#1008)", () => {
  it("computes the union of partially overlapping capability sets by default", () => {
    const first = makeGrant(["connect", "view_address"], {
      grantedAt: "2026-01-01T00:00:00.000Z",
    });
    const second = makeGrant(["view_address", "sign"], {
      grantedAt: "2026-01-02T00:00:00.000Z",
    });

    const scope = computeEffectivePermissionScope([first, second], ORIGIN, ACCOUNT, NETWORK);

    expect(scope).toEqual({
      origin: ORIGIN,
      accountId: ACCOUNT,
      network: NETWORK,
      policy: "union",
      capabilities: ["connect", "view_address", "sign"],
      matchingGrantCount: 2,
    });
  });

  it("is independent of grant record order and per-grant capability order", () => {
    const first = makeGrant(["view_address", "connect"], {
      grantedAt: "2026-01-01T00:00:00.000Z",
    });
    const second = makeGrant(["sign", "view_address"], {
      grantedAt: "2026-01-02T00:00:00.000Z",
    });

    const forward = computeEffectivePermissionScope([first, second], ORIGIN, ACCOUNT, NETWORK);
    const reversed = computeEffectivePermissionScope([second, first], ORIGIN, ACCOUNT, NETWORK);

    expect(reversed).toEqual(forward);
    expect(forward.capabilities).toEqual(["connect", "view_address", "sign"]);
  });

  it("agrees with provider-sdk hasCapability for every capability under the default union policy", () => {
    const grants: PermissionGrant[] = [
      makeGrant(["connect", "view_address"]),
      makeGrant(["view_address", "sign"]),
    ];

    const scope = computeEffectivePermissionScope(grants, ORIGIN, ACCOUNT, NETWORK);

    for (const cap of CONNECT_GRANT_CAPABILITIES) {
      const fromScope = scope.capabilities.includes(cap);
      const fromEffectiveHelper = hasEffectiveCapability(grants, ORIGIN, ACCOUNT, NETWORK, cap);
      const fromProviderSdk = hasCapability(grants, ORIGIN, ACCOUNT, NETWORK, cap);

      expect(fromScope).toBe(true);
      expect(fromEffectiveHelper).toBe(fromProviderSdk);
      expect(fromScope).toBe(fromProviderSdk);
    }

    const partialGrants: PermissionGrant[] = [
      makeGrant(["connect"]),
      makeGrant(["connect", "view_address"]),
    ];
    const partialScope = computeEffectivePermissionScope(partialGrants, ORIGIN, ACCOUNT, NETWORK);

    expect(partialScope.capabilities).toEqual(["connect", "view_address"]);
    for (const cap of CONNECT_GRANT_CAPABILITIES) {
      expect(partialScope.capabilities.includes(cap)).toBe(
        hasCapability(partialGrants, ORIGIN, ACCOUNT, NETWORK, cap),
      );
      expect(hasEffectiveCapability(partialGrants, ORIGIN, ACCOUNT, NETWORK, cap)).toBe(
        hasCapability(partialGrants, ORIGIN, ACCOUNT, NETWORK, cap),
      );
    }
  });

  it("computes the intersection when policy is explicitly set to intersection", () => {
    const first = makeGrant(["connect", "view_address"]);
    const second = makeGrant(["view_address", "sign"]);

    const forward = computeEffectivePermissionScope([first, second], ORIGIN, ACCOUNT, NETWORK, {
      policy: "intersection",
    });
    const reversed = computeEffectivePermissionScope([second, first], ORIGIN, ACCOUNT, NETWORK, {
      policy: "intersection",
    });

    expect(forward).toEqual({
      origin: ORIGIN,
      accountId: ACCOUNT,
      network: NETWORK,
      policy: "intersection",
      capabilities: ["view_address"],
      matchingGrantCount: 2,
    });
    expect(reversed).toEqual(forward);

    expect(
      hasEffectiveCapability([first, second], ORIGIN, ACCOUNT, NETWORK, "view_address", {
        policy: "intersection",
      }),
    ).toBe(true);
    expect(
      hasEffectiveCapability([first, second], ORIGIN, ACCOUNT, NETWORK, "connect", {
        policy: "intersection",
      }),
    ).toBe(false);
    expect(
      hasEffectiveCapability([first, second], ORIGIN, ACCOUNT, NETWORK, "sign", {
        policy: "intersection",
      }),
    ).toBe(false);
  });

  it("handles disjoint capability sets across two grants for the same origin", () => {
    const first = makeGrant(["connect"]);
    const second = makeGrant(["sign"]);

    const unionScope = computeEffectivePermissionScope([first, second], ORIGIN, ACCOUNT, NETWORK, {
      policy: "union",
    });
    const intersectionScope = computeEffectivePermissionScope(
      [first, second],
      ORIGIN,
      ACCOUNT,
      NETWORK,
      { policy: "intersection" },
    );

    expect(unionScope.capabilities).toEqual(["connect", "sign"]);
    expect(unionScope.matchingGrantCount).toBe(2);
    expect(intersectionScope.capabilities).toEqual([]);
    expect(intersectionScope.matchingGrantCount).toBe(2);
  });

  it("deduplicates identical capabilities across grants and within a single grant", () => {
    const first = makeGrant(["connect", "connect", "view_address"]);
    const second = makeGrant(["view_address", "connect"]);

    const unionScope = computeEffectivePermissionScope([first, second], ORIGIN, ACCOUNT, NETWORK);
    const intersectionScope = computeEffectivePermissionScope(
      [first, second],
      ORIGIN,
      ACCOUNT,
      NETWORK,
      { policy: "intersection" },
    );

    expect(unionScope.capabilities).toEqual(["connect", "view_address"]);
    expect(intersectionScope.capabilities).toEqual(["connect", "view_address"]);
  });

  it("merges three or more grants for the same origin consistently", () => {
    const grants = [
      makeGrant(["connect", "view_address"]),
      makeGrant(["view_address", "sign"]),
      makeGrant(["view_address"]),
    ];

    const unionScope = computeEffectivePermissionScope(grants, ORIGIN, ACCOUNT, NETWORK);
    const intersectionScope = computeEffectivePermissionScope(grants, ORIGIN, ACCOUNT, NETWORK, {
      policy: "intersection",
    });

    expect(unionScope.capabilities).toEqual(["connect", "view_address", "sign"]);
    expect(unionScope.matchingGrantCount).toBe(3);
    expect(intersectionScope.capabilities).toEqual(["view_address"]);
    expect(intersectionScope.matchingGrantCount).toBe(3);
  });
});

describe("computeEffectivePermissionScope — isolation and failure modes", () => {
  it("returns an empty scope when no grants match", () => {
    const scope = computeEffectivePermissionScope([], ORIGIN, ACCOUNT, NETWORK);

    expect(scope).toEqual({
      origin: ORIGIN,
      accountId: ACCOUNT,
      network: NETWORK,
      policy: "union",
      capabilities: [],
      matchingGrantCount: 0,
    });
    expect(hasEffectiveCapability([], ORIGIN, ACCOUNT, NETWORK, "connect")).toBe(false);
  });

  it("never merges grants from another origin, another account, or another network", () => {
    const grants: PermissionGrant[] = [
      makeGrant(["connect"]),
      makeGrant(["sign"], { origin: OTHER_ORIGIN }),
      makeGrant(["sign", "view_address"], { accountId: OTHER_ACCOUNT }),
      makeGrant(["sign", "view_address"], { network: "mainnet" }),
    ];

    const scope = computeEffectivePermissionScope(grants, ORIGIN, ACCOUNT, NETWORK);

    expect(scope.capabilities).toEqual(["connect"]);
    expect(scope.matchingGrantCount).toBe(1);
    expect(hasEffectiveCapability(grants, ORIGIN, ACCOUNT, NETWORK, "sign")).toBe(false);
    expect(hasEffectiveCapability(grants, ORIGIN, ACCOUNT, NETWORK, "view_address")).toBe(false);
  });

  it("enforces exact origin matching without conflating casing, trailing slashes, or subdomains", () => {
    const grants: PermissionGrant[] = [
      makeGrant(["connect"]),
      makeGrant(["sign"], { origin: `${ORIGIN}/` }),
      makeGrant(["view_address"], { origin: ORIGIN.toUpperCase() }),
      makeGrant(["sign"], { origin: "https://sub.app.example" }),
    ];

    const scope = computeEffectivePermissionScope(grants, ORIGIN, ACCOUNT, NETWORK);

    expect(scope.capabilities).toEqual(["connect"]);
    expect(scope.matchingGrantCount).toBe(1);
  });

  it("rejects an unsupported merge policy with RangeError", () => {
    const grants = [makeGrant(["connect"]), makeGrant(["sign"])];

    expect(() =>
      computeEffectivePermissionScope(grants, ORIGIN, ACCOUNT, NETWORK, {
        policy: "first-match" as GrantMergePolicy,
      }),
    ).toThrow(RangeError);

    expect(() =>
      hasEffectiveCapability(grants, ORIGIN, ACCOUNT, NETWORK, "connect", {
        policy: "latest-wins" as GrantMergePolicy,
      }),
    ).toThrow(RangeError);
  });

  it("does not mutate the input grants array or capability lists", () => {
    const firstCaps: Capability[] = ["view_address", "connect"];
    const secondCaps: Capability[] = ["sign", "view_address"];
    const grants: PermissionGrant[] = [makeGrant(firstCaps), makeGrant(secondCaps)];

    const scope = computeEffectivePermissionScope(grants, ORIGIN, ACCOUNT, NETWORK);
    scope.capabilities.push("connect");

    expect(firstCaps).toEqual(["view_address", "connect"]);
    expect(secondCaps).toEqual(["sign", "view_address"]);
    expect(grants).toHaveLength(2);
  });

  it("caches and invalidates computed effective scopes cleanly with OriginPermissionCache", () => {
    let now = 1_000;
    const cache = new OriginPermissionCache<readonly Capability[]>({
      ttlMs: 60_000,
      now: () => now,
    });
    const grants = [makeGrant(["connect", "view_address"]), makeGrant(["view_address", "sign"])];

    const scope = computeEffectivePermissionScope(grants, ORIGIN, ACCOUNT, NETWORK);
    cache.set(ORIGIN, scope.capabilities);

    expect(cache.get(ORIGIN)).toEqual(["connect", "view_address", "sign"]);

    now += 10_000;
    cache.invalidate(ORIGIN);
    expect(cache.get(ORIGIN)).toBeUndefined();
  });
});
