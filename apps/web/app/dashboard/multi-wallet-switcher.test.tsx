import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MultiWalletSwitcher, type WalletSummary } from "./multi-wallet-switcher";

const WALLETS: WalletSummary[] = [
  { id: "w1", label: "Personal", address: "GAAA…111", pendingApprovals: 0 },
  { id: "w2", label: "Treasury", address: "GBBB…222", pendingApprovals: 2 },
  { id: "w3", label: "Cold", address: "GCCC…333", pendingApprovals: 0 },
];

function setup(activeWalletId = "w1") {
  const onSwitch = vi.fn();
  const onPendingApproval = vi.fn();
  render(
    <MultiWalletSwitcher
      wallets={WALLETS}
      activeWalletId={activeWalletId}
      onSwitch={onSwitch}
      onPendingApproval={onPendingApproval}
    />,
  );
  return { onSwitch, onPendingApproval };
}

describe("MultiWalletSwitcher (#990)", () => {
  it("shows each wallet's own pending-approval badge", () => {
    setup();
    expect(screen.getByTestId("pending-badge-w2").textContent).toContain("2 pending");
    expect(screen.queryByTestId("pending-badge-w1")).toBeNull();
    expect(screen.queryByTestId("pending-badge-w3")).toBeNull();
  });

  it("switching to a wallet with pending approvals routes to THAT wallet's approval", () => {
    const { onSwitch, onPendingApproval } = setup("w1");

    fireEvent.click(screen.getByText("Treasury"));

    expect(onSwitch).toHaveBeenCalledWith("w2");
    // The approval route gets wallet B's OWN data — not wallet A's badge.
    expect(onPendingApproval).toHaveBeenCalledWith(WALLETS[1]);
    expect(onPendingApproval).toHaveBeenCalledTimes(1);
  });

  it("switching to a wallet without pending approvals does not route to an approval", () => {
    const { onSwitch, onPendingApproval } = setup("w1");
    fireEvent.click(screen.getByText("Cold"));
    expect(onSwitch).toHaveBeenCalledWith("w3");
    expect(onPendingApproval).not.toHaveBeenCalled();
  });

  it("re-selecting the active wallet is a no-op", () => {
    const { onSwitch, onPendingApproval } = setup("w2");
    fireEvent.click(screen.getByText("Treasury"));
    expect(onSwitch).not.toHaveBeenCalled();
    expect(onPendingApproval).not.toHaveBeenCalled();
  });

  it("badge state follows the wallet, not the previously active one", () => {
    // After switching active to w2 (which has the badge), w1's row must not
    // inherit w2's pending state.
    const { rerender } = render(
      <MultiWalletSwitcher
        wallets={WALLETS}
        activeWalletId="w1"
        onSwitch={vi.fn()}
        onPendingApproval={vi.fn()}
      />,
    );
    rerender(
      <MultiWalletSwitcher
        wallets={WALLETS}
        activeWalletId="w2"
        onSwitch={vi.fn()}
        onPendingApproval={vi.fn()}
      />,
    );
    expect(screen.getByTestId("pending-badge-w2")).toBeTruthy();
    expect(screen.queryByTestId("pending-badge-w1")).toBeNull();
    expect(screen.queryByTestId("pending-badge-w3")).toBeNull();
  });
});
