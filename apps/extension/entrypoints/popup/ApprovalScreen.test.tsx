/**
 * Connect/approval screen favicon fallback (#954).
 *
 * The requesting dApp's favicon is trust context, not a requirement: a 404,
 * CORS block, or timeout must degrade to the origin monogram and must never
 * block the approve/reject buttons from rendering.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PendingApprovalSummary } from "../../lib/messages";

const sendMessageMock = vi.fn().mockResolvedValue({});

vi.mock("wxt/browser", () => ({
  browser: {
    runtime: { sendMessage: (message: unknown) => sendMessageMock(message) },
  },
}));

const { ApprovalScreen } = await import("./ApprovalScreen");

const CONNECT_APPROVAL: PendingApprovalSummary = {
  id: "appr-1",
  origin: "https://dapp.example",
  request: { method: "connect", params: { network: "testnet" } },
};

function renderApproval(approval: PendingApprovalSummary = CONNECT_APPROVAL) {
  return render(
    <ApprovalScreen
      approval={approval}
      position={1}
      total={1}
      wallet={undefined}
      onResolved={vi.fn()}
    />,
  );
}

afterEach(() => {
  cleanup();
  sendMessageMock.mockClear();
});

describe("ApprovalScreen favicon (#954)", () => {
  it("renders the requesting origin's favicon for a connect request", () => {
    renderApproval();
    const img = document.querySelector<HTMLImageElement>(".mono-mark img.favicon");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toBe("https://dapp.example/favicon.ico");
    // Trust context still shows origin text alongside the icon.
    expect(screen.getByText("dapp.example")).toBeTruthy();
  });

  it("falls back to the origin monogram when the favicon fails to load, without blocking the actions", () => {
    renderApproval();
    const img = document.querySelector<HTMLImageElement>(".mono-mark img.favicon");
    expect(img).not.toBeNull();

    fireEvent.error(img!);

    // Broken image is gone; the monogram ("D" for dapp.example) takes its place.
    expect(document.querySelector(".mono-mark img.favicon")).toBeNull();
    expect(document.querySelector(".mono-mark")?.textContent).toBe("D");
    // Approve/reject still render and remain usable.
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect" })).toBeTruthy();
  });

  it("uses the monogram directly for origins without a fetchable favicon URL", () => {
    renderApproval({ ...CONNECT_APPROVAL, origin: "not a url" });
    expect(document.querySelector(".mono-mark img.favicon")).toBeNull();
    expect(document.querySelector(".mono-mark")?.textContent).toBe("N");
    expect(screen.getByRole("button", { name: "Connect" })).toBeTruthy();
  });
});
