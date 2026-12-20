"use client";

import { useState } from "react";
import type { Network } from "@vellar/types";
import { LpActionButton } from "@/app/landing/ui";
import { walletConfig } from "@/lib/config";
import { createHistoryClient, type HistoryClient } from "@/lib/history";
import type { HistoryTx } from "@/lib/history-types";

// Settings → export account activity (#960).
//
// The dashboard's activity panel pages for DISPLAY (a bounded screen of the
// newest rows); an export is a different contract — the user asked for their
// FULL history, so the export must walk every backend page until the cursor
// is exhausted rather than silently truncating at the first page. The
// pagination itself lives in collectAllActivity, kept pure and client-
// injectable so the completeness guarantee is unit-testable without the SDK.

export const EXPORT_PAGE_SIZE = 100;
/**
 * Safety bound on pages walked for one export. At EXPORT_PAGE_SIZE rows per
 * page this covers ~100k rows — far beyond any realistic account history —
 * while guaranteeing a misbehaving cursor can never loop forever.
 */
export const MAX_EXPORT_PAGES = 1000;

/**
 * Fetch EVERY history page for the account, newest first, de-duplicated by
 * row id (page boundaries can repeat a row, same as the dashboard list).
 * Throws rather than truncating if the page bound is hit or the client
 * fails — a partial export presented as complete would be worse than an
 * explicit error.
 */
export async function collectAllActivity(
  client: Pick<HistoryClient, "fetchPage">,
  args: { accountId: string; network: Network },
  pageSize: number = EXPORT_PAGE_SIZE,
): Promise<HistoryTx[]> {
  const rows: HistoryTx[] = [];
  const seenRows = new Set<string>();
  // A repeated cursor means the backend is not advancing; stop rather than
  // loop (the rows collected so far are still returned by the caller's own
  // error path only if we throw — here we break and let the caller decide).
  const seenCursors = new Set<string>();

  let cursor: string | undefined;
  for (let page = 0; page < MAX_EXPORT_PAGES; page += 1) {
    const result = await client.fetchPage({ ...args, cursor, pageSize });
    for (const row of result.rows) {
      if (seenRows.has(row.id)) continue;
      seenRows.add(row.id);
      rows.push(row);
    }
    cursor = result.nextCursor;
    if (cursor === undefined) return rows;
    if (seenCursors.has(cursor)) {
      throw new Error("Activity export cursor did not advance; export aborted.");
    }
    seenCursors.add(cursor);
  }
  throw new Error(`Activity export exceeded ${MAX_EXPORT_PAGES} pages; export aborted.`);
}

export function activityExportFilename(accountId: string, network: Network): string {
  return `vellar-activity-${accountId}-${network}.json`;
}

function downloadJson(filename: string, rows: HistoryTx[]): void {
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

let sharedClient: HistoryClient | undefined;
function historyClient(): HistoryClient {
  sharedClient ??= createHistoryClient({
    rpcUrl: walletConfig().rpcUrl,
    horizonUrl: walletConfig().horizonUrl,
    networkPassphrase: walletConfig().networkPassphrase,
  });
  return sharedClient;
}

export function ExportDataCard({
  accountId,
  network,
}: {
  accountId: string;
  network: Network;
}) {
  const [state, setState] = useState<"idle" | "exporting" | "done" | "error">("idle");
  const [exported, setExported] = useState<number | null>(null);

  async function exportData() {
    setState("exporting");
    try {
      const rows = await collectAllActivity(historyClient(), { accountId, network });
      downloadJson(activityExportFilename(accountId, network), rows);
      setExported(rows.length);
      setState("done");
    } catch {
      setState("error");
    }
  }

  return (
    <section className="lpa-panel">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold">Export activity</h2>
          <p className="mt-1 text-sm text-[var(--ink-soft,#555)]">
            Download your full transaction history as JSON — every page, not just the most recent
            screen.
          </p>
          {state === "done" && exported !== null && (
            <p className="mt-1 text-sm" role="status">
              Exported {exported} transaction{exported === 1 ? "" : "s"}.
            </p>
          )}
          {state === "error" && (
            <p className="mt-1 text-sm text-red-600" role="alert">
              Export failed — try again.
            </p>
          )}
        </div>
        <LpActionButton onClick={() => void exportData()} disabled={state === "exporting"}>
          {state === "exporting" ? "Exporting…" : "Export JSON"}
        </LpActionButton>
      </div>
    </section>
  );
}
