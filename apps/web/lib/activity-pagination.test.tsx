import { describe, it, expect, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

/** #934: a page boundary between two transactions in the same ledger. */
const fetchPage = vi.fn();
vi.mock("./history", () => ({ createHistoryClient: () => ({ fetchPage }) }));
vi.mock("./config", () => ({
  walletConfig: () => ({ rpcUrl: "", horizonUrl: "", networkPassphrase: "" }),
}));

import { useActivity } from "./activity";

const row = (id: string) => ({ id, ledger: 100 });

describe("useActivity pagination within one ledger (#934)", () => {
  it("keeps both rows exactly once when the boundary row is returned twice", async () => {
    fetchPage.mockImplementation(async ({ cursor }: { cursor?: string }) =>
      cursor === undefined
        ? { rows: [row("tx-a")], nextCursor: "after-a" }
        : { rows: [row("tx-a"), row("tx-b")], nextCursor: undefined },
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useActivity("account", "testnet" as never), { wrapper });
    await waitFor(() => expect(result.current.rows).toHaveLength(1));

    await act(async () => {
      await result.current.loadMore();
    });
    await waitFor(() => expect(result.current.rows).toHaveLength(2));

    expect(result.current.rows.map((r) => r.id)).toEqual(["tx-a", "tx-b"]);
    expect(fetchPage).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "after-a" }));
  });
});
