import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryTx } from "@/lib/history-types";

/**
 * #960: exporting account activity must page through the FULL history — an
 * account with more transactions than one backend page returns must not be
 * silently truncated to the first page.
 */

const fetchPage = vi.fn();

vi.mock("@/lib/history", () => ({
  createHistoryClient: () => ({ fetchPage }),
}));
vi.mock("@/lib/config", () => ({
  walletConfig: () => ({ rpcUrl: "", horizonUrl: "", networkPassphrase: "" }),
}));

import { collectAllActivity, ExportDataCard, activityExportFilename } from "./export-data";

function row(id: string): HistoryTx {
  return {
    id,
    kind: "soroban",
    direction: "in",
    counterparty: "GDEST",
    amount: 1n,
    asset: { kind: "soroban", code: "XLM", decimals: 7, contractId: "" },
    timestamp: "2026-07-16T10:00:00.000Z",
    status: "success",
    txHash: "aa".repeat(32),
  };
}

const client = { fetchPage };
const args = { accountId: "CABC", network: "testnet" as const };

beforeEach(() => {
  fetchPage.mockReset();
});

describe("collectAllActivity (#960)", () => {
  it("pages through every backend page until the cursor is exhausted", async () => {
    // Three pages, more rows than EXPORT_PAGE_SIZE would return in one call —
    // the export must not stop at page one.
    fetchPage
      .mockResolvedValueOnce({
        rows: Array.from({ length: 5 }, (_, i) => row(`p1-${i}`)),
        nextCursor: "cursor-2",
      })
      .mockResolvedValueOnce({
        rows: Array.from({ length: 5 }, (_, i) => row(`p2-${i}`)),
        nextCursor: "cursor-3",
      })
      .mockResolvedValueOnce({
        rows: [row("p3-0")],
        nextCursor: undefined,
      });

    const rows = await collectAllActivity(client, args, 5);

    expect(rows).toHaveLength(11);
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(fetchPage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ cursor: undefined, pageSize: 5 }),
    );
    expect(fetchPage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursor: "cursor-2" }),
    );
    expect(fetchPage).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ cursor: "cursor-3" }),
    );
  });

  it("de-duplicates rows repeated across a page boundary", async () => {
    fetchPage
      .mockResolvedValueOnce({ rows: [row("tx-a"), row("tx-b")], nextCursor: "c2" })
      .mockResolvedValueOnce({ rows: [row("tx-b"), row("tx-c")], nextCursor: undefined });

    const rows = await collectAllActivity(client, args);
    expect(rows.map((r) => r.id)).toEqual(["tx-a", "tx-b", "tx-c"]);
  });

  it("returns a single page when the history fits in one", async () => {
    fetchPage.mockResolvedValueOnce({ rows: [row("only")], nextCursor: undefined });
    const rows = await collectAllActivity(client, args);
    expect(rows).toHaveLength(1);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it("propagates a mid-export fetch failure instead of returning a truncated export", async () => {
    fetchPage
      .mockResolvedValueOnce({ rows: [row("tx-a")], nextCursor: "c2" })
      .mockRejectedValueOnce(new Error("rpc unavailable"));

    await expect(collectAllActivity(client, args)).rejects.toThrow("rpc unavailable");
  });
});

describe("ExportDataCard", () => {
  it("exports the full paginated history on click", async () => {
    fetchPage
      .mockResolvedValueOnce({ rows: [row("tx-1")], nextCursor: "c2" })
      .mockResolvedValueOnce({ rows: [row("tx-2")], nextCursor: undefined });

    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<ExportDataCard accountId="CABC" network="testnet" />);
    fireEvent.click(screen.getByRole("button", { name: /export json/i }));

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(/2 transactions/),
    );
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);

    click.mockRestore();
    vi.unstubAllGlobals();
  });

  it("names the export file after the account and network", () => {
    expect(activityExportFilename("CABC", "testnet")).toBe("vellar-activity-CABC-testnet.json");
  });
});
