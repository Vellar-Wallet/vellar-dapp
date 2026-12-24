import { describe, expect, it, vi } from "vitest";
import type { VerificationStatusResult } from "@vellar/verification-sdk";
import { classifyContractTrust, lookupContractTrust } from "./verification";

// #583: the approval screen must tell a contract with NO verification record
// at all apart from one that was explicitly checked and found unverified, and
// both apart from a failed/in-flight lookup.

describe("classifyContractTrust", () => {
  it("a failed lookup is 'error', regardless of any stale result", () => {
    expect(classifyContractTrust(undefined, true)).toBe("error");
    expect(
      classifyContractTrust({ contractId: "C1", status: "verified", recordId: "r1" }, true),
    ).toBe("error");
  });

  it("no result yet (lookup in flight) is 'loading'", () => {
    expect(classifyContractTrust(undefined, false)).toBe("loading");
  });

  it("status 'unverified' with no recordId means no record at all", () => {
    expect(classifyContractTrust({ contractId: "C1", status: "unverified" }, false)).toBe(
      "no_record",
    );
  });

  it("status 'unverified' WITH a recordId is an explicit unverified result, not a missing record", () => {
    expect(
      classifyContractTrust({ contractId: "C1", status: "unverified", recordId: "r1" }, false),
    ).toBe("unverified");
  });

  it("other terminal statuses pass through unchanged", () => {
    expect(
      classifyContractTrust({ contractId: "C1", status: "verified", recordId: "r1" }, false),
    ).toBe("verified");
    expect(
      classifyContractTrust({ contractId: "C1", status: "failed", recordId: "r1" }, false),
    ).toBe("failed");
    expect(
      classifyContractTrust({ contractId: "C1", status: "dead_letter", recordId: "r1" }, false),
    ).toBe("dead_letter");
    expect(
      classifyContractTrust({ contractId: "C1", status: "building", recordId: "r1" }, false),
    ).toBe("building");
  });

  it("in-flight backfill statuses ('submitted', 'building') stay pending even without a recordId (#854)", () => {
    expect(
      classifyContractTrust({ contractId: "C1", status: "submitted", recordId: "r1" }, false),
    ).toBe("submitted");
    expect(classifyContractTrust({ contractId: "C1", status: "submitted" }, false)).toBe(
      "submitted",
    );
    expect(classifyContractTrust({ contractId: "C1", status: "building" }, false)).toBe("building");
  });

  it("maps missing or unrecognized status payloads to 'error', never silently 'unverified' (#854)", () => {
    expect(classifyContractTrust({} as VerificationStatusResult, false)).toBe("error");
    expect(
      classifyContractTrust(
        { contractId: "C1", status: "backfilling" as VerificationStatusResult["status"] },
        false,
      ),
    ).toBe("error");
  });
});

// #814: verification-service 503s (and any other thrown failure) must surface
// as an "unknown" error badge, never as "unverified", while the approval screen
// stays usable. The lookup is injectable so this path does not need a server.
describe("lookupContractTrust", () => {
  function clientReturning(result: VerificationStatusResult) {
    return { getStatus: vi.fn().mockResolvedValue(result) };
  }

  it("maps a 503 from the service to 'error', not 'unverified'", async () => {
    const client = {
      getStatus: vi.fn().mockRejectedValue(new Error("503 Service Unavailable")),
    };
    await expect(lookupContractTrust("C1", client)).resolves.toBe("error");
    expect(client.getStatus).toHaveBeenCalledWith("C1");
  });

  it("maps a plain network throw to 'error'", async () => {
    const client = { getStatus: vi.fn().mockRejectedValue(new Error("network down")) };
    await expect(lookupContractTrust("C1", client)).resolves.toBe("error");
  });

  it("passes a verified result through", async () => {
    const client = clientReturning({ contractId: "C1", status: "verified", recordId: "r1" });
    await expect(lookupContractTrust("C1", client)).resolves.toBe("verified");
  });

  it("keeps the no-record distinction on a clean lookup", async () => {
    const client = clientReturning({ contractId: "C1", status: "unverified" });
    await expect(lookupContractTrust("C1", client)).resolves.toBe("no_record");
  });

  it("preserves in-flight backfill statuses ('submitted', 'building') on lookup (#854)", async () => {
    const submitted = clientReturning({
      contractId: "C1",
      status: "submitted",
      recordId: "r-backfill",
    });
    await expect(lookupContractTrust("C1", submitted)).resolves.toBe("submitted");

    const building = clientReturning({
      contractId: "C1",
      status: "building",
      recordId: "r-backfill",
    });
    await expect(lookupContractTrust("C1", building)).resolves.toBe("building");
  });

  it("maps a malformed status payload to 'error' rather than 'unverified' (#854)", async () => {
    const client = clientReturning({} as VerificationStatusResult);
    await expect(lookupContractTrust("C1", client)).resolves.toBe("error");
  });
});
