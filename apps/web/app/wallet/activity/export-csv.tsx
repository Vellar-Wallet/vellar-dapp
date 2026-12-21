"use client";

// Activity CSV export (#977).
//
// Transaction memos are free text — they can contain commas, double quotes,
// and newlines. Written raw into a CSV row, a memo containing a comma or a
// line break would split into extra columns or break the row across lines,
// producing
// a file that opens misaligned in spreadsheets. `escapeCsvField` applies
// RFC 4180 quoting: fields containing `,` `"` `\r` or `\n` are wrapped in
// double quotes with embedded quotes doubled.

export interface CsvActivityRow {
  /** ISO-8601 timestamp. */
  timestamp: string;
  kind: string;
  direction: string;
  counterparty: string;
  /** Pre-formatted amount+asset label, e.g. "1.5 XLM". */
  amount: string;
  status: string;
  txHash: string;
  /** Optional free-text memo — the field that needs quoting. */
  memo?: string;
}

const CSV_COLUMNS = [
  "timestamp",
  "kind",
  "direction",
  "counterparty",
  "amount",
  "status",
  "txHash",
  "memo",
] as const;

/** RFC 4180 field escaping. */
export function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Serialize activity rows to CSV text (header + CRLF rows). */
export function activityToCsv(rows: readonly CsvActivityRow[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.timestamp,
        row.kind,
        row.direction,
        row.counterparty,
        row.amount,
        row.status,
        row.txHash,
        row.memo ?? "",
      ]
        .map(escapeCsvField)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

/** Trigger a browser download of the CSV. */
export function downloadActivityCsv(
  rows: readonly CsvActivityRow[],
  filename = "activity.csv",
): void {
  const blob = new Blob([activityToCsv(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** Minimal CSV row parser for tests/verification: splits on commas but
 * honors quoted fields. Not a general CSV parser — export-shape only. */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/** Export button for the activity panel. */
export function ExportCsvButton({
  rows,
  filename,
}: {
  rows: readonly CsvActivityRow[];
  filename?: string;
}) {
  return (
    <button type="button" onClick={() => downloadActivityCsv(rows, filename)}>
      Export CSV
    </button>
  );
}
