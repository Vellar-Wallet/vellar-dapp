import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalScreen } from "../entrypoints/popup/ApprovalScreen";
import type { PendingApprovalSummary } from "../lib/messages";

const defaultSummary = {
  operations: [{ kind: "contract-call" as const, contract: "C-CONTRACT", fn: "swap" }],
  movesValue: false,
};

const { observeTrustUpdate, summarizeTransactionMock } = vi.hoisted(() => ({
  observeTrustUpdate: vi.fn(),
  summarizeTransactionMock: vi.fn(),
}));

summarizeTransactionMock.mockImplementation(() => defaultSummary);

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    // React silently ignores state updates after unmount. Observe the
    // approval badge's setter directly so the test detects those calls.
    useState<S>(initial: S | (() => S)) {
      const [value, setValue] = react.useState(initial);
      if (initial !== "loading") return [value, setValue] as const;
      const setTrust: typeof setValue = (next) => {
        observeTrustUpdate(next);
        setValue(next);
      };
      return [value, setTrust] as const;
    },
  };
});

vi.mock("wxt/browser", () => ({ browser: {} }));
vi.mock("../lib/tx-summary", () => ({
  summarizeTransaction: (...args: unknown[]) => summarizeTransactionMock(...args),
}));

const approval: PendingApprovalSummary = {
  id: "approval-1",
  origin: "https://dapp.example",
  request: { method: "sign_transaction", params: { xdr: "mock-xdr", network: "testnet" } },
};

function renderApproval() {
  const lookup = Promise.withResolvers<Response>();
  const fetchStatus = vi.fn(() => lookup.promise);
  vi.stubGlobal("fetch", fetchStatus);
  const view = render(
    <ApprovalScreen
      approval={approval}
      position={1}
      total={1}
      wallet={undefined}
      onResolved={vi.fn()}
    />,
  );
  return { ...view, lookup, fetchStatus };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  observeTrustUpdate.mockClear();
  summarizeTransactionMock.mockReset();
  summarizeTransactionMock.mockImplementation(() => defaultSummary);
});

describe("approval TrustBadge lookup", () => {
  it.each(["verified", "error"] as const)(
    "transitions from loading to %s while mounted",
    async (status) => {
      const { lookup, fetchStatus } = renderApproval();
      const badge = await screen.findByRole("status");
      expect(badge.getAttribute("data-status")).toBe("loading");
      expect(fetchStatus).toHaveBeenCalledOnce();

      await act(async () => {
        if (status === "error") lookup.reject(new Error("lookup failed"));
        else lookup.resolve(Response.json({ status, recordId: "record-1" }));
      });
      expect(badge.getAttribute("data-status")).toBe(status);
      expect(observeTrustUpdate).toHaveBeenCalledWith(status);
    },
  );

  it.each(["verified", "error"] as const)(
    "ignores a late %s result after unmount",
    async (status) => {
      const { lookup, fetchStatus, unmount } = renderApproval();
      expect((await screen.findByRole("status")).getAttribute("data-status")).toBe("loading");
      expect(fetchStatus).toHaveBeenCalledOnce();
      unmount();
      observeTrustUpdate.mockClear();

      await act(async () => {
        if (status === "error") lookup.reject(new Error("lookup failed"));
        else lookup.resolve(Response.json({ status, recordId: "record-1" }));
      });
      expect(observeTrustUpdate).not.toHaveBeenCalled();
    },
  );
});

describe("approval backfill-in-progress vs never-verified vs explicitly-failed (#854)", () => {
  it.each([
    { status: "submitted" as const, recordId: "rec-backfill-1", httpStatus: 200 },
    { status: "building" as const, recordId: "rec-backfill-2", httpStatus: 200 },
    { status: "submitted" as const, recordId: undefined, httpStatus: 202 },
    { status: "building" as const, recordId: undefined, httpStatus: 200 },
  ])(
    "renders in-progress pending treatment for $status (recordId=$recordId, HTTP $httpStatus), not never-verified or failed",
    async ({ status, recordId, httpStatus }) => {
      const { lookup } = renderApproval();
      const badge = await screen.findByRole("status");
      expect(badge.getAttribute("data-status")).toBe("loading");
      expect(badge.getAttribute("data-tone")).toBe("pending");
      expect(badge.textContent).toContain("Checking verification…");

      await act(async () => {
        lookup.resolve(
          new Response(
            JSON.stringify({
              contractId: "C-CONTRACT",
              status,
              ...(recordId ? { recordId } : {}),
            }),
            { status: httpStatus, headers: { "content-type": "application/json" } },
          ),
        );
      });

      expect(badge.getAttribute("data-status")).toBe(status);
      expect(badge.getAttribute("data-tone")).toBe("pending");
      expect(badge.textContent).toContain("Verification in progress");
      expect(badge.getAttribute("aria-label")).toBe(
        "Contract trust status: Verification in progress",
      );

      // Must not be misread as never-verified or explicitly failed.
      expect(badge.getAttribute("data-status")).not.toBe("no_record");
      expect(badge.getAttribute("data-status")).not.toBe("unverified");
      expect(badge.getAttribute("data-status")).not.toBe("failed");
      expect(badge.getAttribute("data-tone")).not.toBe("neutral");
      expect(badge.getAttribute("data-tone")).not.toBe("warning");

      // Best-effort lookup must never block the user from signing or rejecting.
      expect((screen.getByRole("button", { name: "Sign" }) as HTMLButtonElement).disabled).toBe(
        false,
      );
      expect((screen.getByRole("button", { name: "Reject" }) as HTMLButtonElement).disabled).toBe(
        false,
      );
    },
  );

  it("distinguishes an actively backfilling contract from never-verified and explicitly-failed contracts in the same approval", async () => {
    const contracts = {
      backfilling: "C-BACKFILL-CONTRACT",
      neverVerified: "C-NEVER-VERIFIED",
      explicitFailed: "C-FAILED-CONTRACT",
      deadLetter: "C-DEAD-LETTER-CONTRACT",
    };

    summarizeTransactionMock.mockReturnValue({
      operations: [
        { kind: "contract-call", contract: contracts.backfilling, fn: "swap" },
        { kind: "contract-call", contract: contracts.neverVerified, fn: "mint" },
        { kind: "contract-call", contract: contracts.explicitFailed, fn: "burn" },
        { kind: "contract-call", contract: contracts.deadLetter, fn: "claim" },
      ],
      movesValue: false,
    });

    const payloads: Record<string, unknown> = {
      [contracts.backfilling]: {
        contractId: contracts.backfilling,
        status: "building",
        recordId: "rec-bf",
      },
      [contracts.neverVerified]: {
        contractId: contracts.neverVerified,
        status: "unverified",
      },
      [contracts.explicitFailed]: {
        contractId: contracts.explicitFailed,
        status: "failed",
        recordId: "rec-fail",
      },
      [contracts.deadLetter]: {
        contractId: contracts.deadLetter,
        status: "dead_letter",
        recordId: "rec-dlq",
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input.toString();
        const match = Object.entries(payloads).find(([id]) => url.includes(`/${id}/status`));
        if (!match) return new Response("not found", { status: 404 });
        return Response.json(match[1]);
      }),
    );

    render(
      <ApprovalScreen
        approval={approval}
        position={1}
        total={1}
        wallet={undefined}
        onResolved={vi.fn()}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    const badges = await screen.findAllByRole("status");
    expect(badges).toHaveLength(4);

    const [backfillingBadge, neverVerifiedBadge, failedBadge, deadLetterBadge] = badges;

    // Actively backfilling -> in-progress pending treatment
    expect(backfillingBadge!.getAttribute("data-status")).toBe("building");
    expect(backfillingBadge!.getAttribute("data-tone")).toBe("pending");
    expect(backfillingBadge!.textContent).toContain("Verification in progress");

    // Never verified -> neutral no_record treatment
    expect(neverVerifiedBadge!.getAttribute("data-status")).toBe("no_record");
    expect(neverVerifiedBadge!.getAttribute("data-tone")).toBe("neutral");
    expect(neverVerifiedBadge!.textContent).toContain("No verification record");

    // Explicitly failed & dead_letter -> warning treatment
    expect(failedBadge!.getAttribute("data-status")).toBe("failed");
    expect(failedBadge!.getAttribute("data-tone")).toBe("warning");
    expect(failedBadge!.textContent).toContain("Verification failed");

    expect(deadLetterBadge!.getAttribute("data-status")).toBe("dead_letter");
    expect(deadLetterBadge!.getAttribute("data-tone")).toBe("warning");
    expect(deadLetterBadge!.textContent).toContain("Verification failed");

    // All three categories are visually distinct in tone and copy.
    expect(
      new Set([
        backfillingBadge!.getAttribute("data-tone"),
        neverVerifiedBadge!.getAttribute("data-tone"),
        failedBadge!.getAttribute("data-tone"),
      ]).size,
    ).toBe(3);
    expect(
      new Set([
        backfillingBadge!.textContent,
        neverVerifiedBadge!.textContent,
        failedBadge!.textContent,
      ]).size,
    ).toBe(3);
  });

  it("renders an explicit unknown/error treatment when the lookup returns 503 during backfill", async () => {
    const { lookup } = renderApproval();
    const badge = await screen.findByRole("status");
    expect(badge.getAttribute("data-status")).toBe("loading");

    await act(async () => {
      lookup.resolve(
        new Response(JSON.stringify({ error: "service_unavailable" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      );
    });

    expect(badge.getAttribute("data-status")).toBe("error");
    expect(badge.getAttribute("data-tone")).toBe("error");
    expect(badge.textContent).toContain("Couldn't check verification");
    expect((screen.getByRole("button", { name: "Sign" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it.each([
    { label: "empty JSON body", body: {} },
    {
      label: "unrecognized transitional status",
      body: { contractId: "C-CONTRACT", status: "backfilling" },
    },
  ])(
    "renders unknown/error treatment instead of silently falling back to unverified on $label",
    async ({ body }) => {
      const { lookup } = renderApproval();
      const badge = await screen.findByRole("status");

      await act(async () => {
        lookup.resolve(Response.json(body));
      });

      expect(badge.getAttribute("data-status")).toBe("error");
      expect(badge.getAttribute("data-tone")).toBe("error");
      expect(badge.textContent).toContain("Couldn't check verification");
      expect(badge.textContent).not.toContain("Unverified");
    },
  );

  it("ignores a stale backfill response when the approval switches to another contract", async () => {
    const firstLookup = Promise.withResolvers<Response>();
    const secondLookup = Promise.withResolvers<Response>();
    let callCount = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        callCount += 1;
        return callCount === 1 ? firstLookup.promise : secondLookup.promise;
      }),
    );

    summarizeTransactionMock.mockImplementation((xdr: string) => ({
      operations: [
        {
          kind: "contract-call",
          contract: xdr === "xdr-1" ? "C-FIRST-BACKFILL" : "C-SECOND-VERIFIED",
          fn: "swap",
        },
      ],
      movesValue: false,
    }));

    const firstApproval: PendingApprovalSummary = {
      id: "approval-1",
      origin: "https://dapp.example",
      request: { method: "sign_transaction", params: { xdr: "xdr-1", network: "testnet" } },
    };
    const secondApproval: PendingApprovalSummary = {
      id: "approval-2",
      origin: "https://dapp.example",
      request: { method: "sign_transaction", params: { xdr: "xdr-2", network: "testnet" } },
    };

    const { rerender } = render(
      <ApprovalScreen
        approval={firstApproval}
        position={1}
        total={2}
        wallet={undefined}
        onResolved={vi.fn()}
      />,
    );

    const badge = await screen.findByRole("status");
    expect(badge.getAttribute("data-status")).toBe("loading");

    rerender(
      <ApprovalScreen
        approval={secondApproval}
        position={2}
        total={2}
        wallet={undefined}
        onResolved={vi.fn()}
      />,
    );

    // Resolve the second contract as verified, then let the first contract's
    // late "failed" or "submitted" response arrive.
    await act(async () => {
      secondLookup.resolve(
        Response.json({ contractId: "C-SECOND-VERIFIED", status: "verified", recordId: "r-2" }),
      );
    });
    expect(badge.getAttribute("data-status")).toBe("verified");

    await act(async () => {
      firstLookup.resolve(
        Response.json({ contractId: "C-FIRST-BACKFILL", status: "submitted", recordId: "r-1" }),
      );
    });
    expect(badge.getAttribute("data-status")).toBe("verified");
  });
});
