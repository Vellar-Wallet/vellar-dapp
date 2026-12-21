import { describe, expect, it } from "vitest";
import {
  activityToCsv,
  escapeCsvField,
  parseCsvLine,
  type CsvActivityRow,
} from "./export-csv";

const BASE_ROW: CsvActivityRow = {
  timestamp: "2026-01-01T00:00:00.000Z",
  kind: "soroban",
  direction: "out",
  counterparty: "CDYLXSYEE7CSPM3JTU52TODQWVUMDUZVFIDPEAVGDCBO7Q4YFKYHHR4W",
  amount: "1.5 XLM",
  status: "success",
  txHash: "abc123",
};

describe("escapeCsvField (#977)", () => {
  it("leaves plain values untouched", () => {
    expect(escapeCsvField("hello")).toBe("hello");
    expect(escapeCsvField("1.5 XLM")).toBe("1.5 XLM");
  });

  it("quotes fields containing a comma", () => {
    expect(escapeCsvField("paid, thanks")).toBe('"paid, thanks"');
  });

  it("quotes and doubles embedded double quotes", () => {
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
  });

  it("quotes fields containing newlines and CR", () => {
    expect(escapeCsvField("line1\nline2")).toBe('"line1\nline2"');
    expect(escapeCsvField("a\rb")).toBe('"a\rb"');
    expect(escapeCsvField("a\r\nb")).toBe('"a\r\nb"');
  });
});

describe("activityToCsv", () => {
  it("writes a header and one row per transaction", () => {
    const csv = activityToCsv([BASE_ROW]);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe(
      "timestamp,kind,direction,counterparty,amount,status,txHash,memo",
    );
    expect(lines).toHaveLength(2);
  });

  it("keeps a memo with comma, newline and quote inside ONE row", () => {
    const memo = 'paid, "ref"\n#123';
    const csv = activityToCsv([{ ...BASE_ROW, memo }]);
    // The embedded \n is inside quotes, so splitting on CRLF still yields
    // exactly header + one data row.
    const records = csv.split("\r\n").filter((l) => l.length > 0);
    expect(records).toHaveLength(2);

    // And the row parses back to the original field count with the memo
    // intact (embedded newline survives inside the quoted field).
    const rowLine = records[1]!;
    expect(parseCsvLine(rowLine)).toHaveLength(8);
    expect(parseCsvLine(rowLine)[7]).toBe(memo);
  });

  it("round-trips a hostile memo through parseCsvLine", () => {
    const memo = 'a,"b"\nc,d';
    const csv = activityToCsv([{ ...BASE_ROW, memo }]);
    const fields = parseCsvLine(csv.split("\r\n")[1]!);
    expect(fields[7]).toBe(memo);
    // Every other column stayed put — the memo didn't shift them.
    expect(fields[0]).toBe(BASE_ROW.timestamp);
    expect(fields[6]).toBe(BASE_ROW.txHash);
  });

  it("empty memo produces an empty final field, not a missing column", () => {
    const csv = activityToCsv([{ ...BASE_ROW, memo: undefined }]);
    expect(parseCsvLine(csv.split("\r\n")[1]!)).toHaveLength(8);
    expect(csv).toContain("abc123,");
  });
});
