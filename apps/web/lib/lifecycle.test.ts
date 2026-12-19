import { afterEach, describe, expect, it, vi } from "vitest";
import type { CleanupPlan } from "@vellar/types";
import { walletConfig } from "./config";
import {
  ACCOUNT_NOT_FOUND_CODE,
  AccountNotFoundError,
  LifecycleApiError,
  isAccountNotFoundError,
  planCleanup,
} from "./lifecycle";

const G1 = "GCMCEGOUVALP2H6LTY7IPUUMSFKDQUMK3SDU5DI7LETNEZZKHRIIALKM";
const G2 = "GDQNY3PBOJOKYZSRMK2S7LHHGWZIUISD4QORETLMXEWXBI7KFZZMKTL3";

const plan: CleanupPlan = {
  accountId: G1,
  destination: G2,
  blockers: [],
  estimatedTransactions: 1,
  mergeReady: true,
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lifecycle planCleanup", () => {
  it("returns the cleanup plan on the happy path", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { plan }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(planCleanup(G1, G2)).resolves.toEqual({ plan });

    expect(fetchMock).toHaveBeenCalledWith(`${walletConfig().apiUrl}/lifecycle/plan`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accountId: G1, destination: G2 }),
    });
  });

  it("maps a 404 account_not_found to a distinct account-not-found state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(404, { error: ACCOUNT_NOT_FOUND_CODE })),
    );

    const error = await planCleanup(G1, G2).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AccountNotFoundError);
    expect(error).toBeInstanceOf(LifecycleApiError);
    expect(isAccountNotFoundError(error)).toBe(true);
    expect(error).toMatchObject({
      name: "AccountNotFoundError",
      status: 404,
      code: ACCOUNT_NOT_FOUND_CODE,
    });
    expect((error as Error).message).toMatch(/not found/i);
    expect((error as Error).message).toMatch(/merged away/i);
  });

  it("keeps other 404 failures as generic lifecycle API errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(404, { error: "route_not_found" })),
    );

    const error = await planCleanup(G1, G2).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(LifecycleApiError);
    expect(error).not.toBeInstanceOf(AccountNotFoundError);
    expect(isAccountNotFoundError(error)).toBe(false);
    expect(error).toMatchObject({
      name: "LifecycleApiError",
      status: 404,
      code: "route_not_found",
      message: "route_not_found",
    });
  });

  it("keeps a blocked-plan validation failure as a generic lifecycle API error with its plan", async () => {
    const blockedPlan: CleanupPlan = { ...plan, mergeReady: false };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(400, {
          error: "trustline_error",
          message: "Cannot read trustlines",
          plan: blockedPlan,
        }),
      ),
    );

    const error = await planCleanup(G1, G2).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(LifecycleApiError);
    expect(error).not.toBeInstanceOf(AccountNotFoundError);
    expect(error).toMatchObject({
      status: 400,
      code: "trustline_error",
      message: "Cannot read trustlines",
      plan: blockedPlan,
    });
  });

  it("falls back to a generic message for non-JSON failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("gateway exploded", { status: 500 })),
    );

    const error = await planCleanup(G1, G2).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(LifecycleApiError);
    expect(isAccountNotFoundError(error)).toBe(false);
    expect(error).toMatchObject({
      status: 500,
      message: "Request failed (500)",
    });
  });
});
