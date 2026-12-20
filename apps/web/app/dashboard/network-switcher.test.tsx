import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  ApprovalInvalidatedError,
  createPendingApproval,
  NetworkSwitcher,
  switchNetwork,
} from "./network-switcher";

/**
 * #962: switching networks while a passkey approval modal for a pending
 * transaction is open must close/invalidate that approval — the transaction
 * was built for the previous network and must not remain signable.
 */

describe("switchNetwork", () => {
  it("cancels the pending approval BEFORE reporting the new network", () => {
    const order: string[] = [];
    const approval = createPendingApproval("testnet");
    const onSwitch = vi.fn(() => order.push("switch"));
    const cancel = vi.fn(() => {
      order.push("cancel");
      approval.cancel();
    });
    // Wrap so we can observe ordering while still mutating the real approval.
    const spy = { ...approval, cancel };

    const changed = switchNetwork("testnet", "mainnet", spy, onSwitch);

    expect(changed).toBe(true);
    expect(order).toEqual(["cancel", "switch"]);
    expect(onSwitch).toHaveBeenCalledWith("mainnet");
  });

  it("invalidates the approval so a stale approve can never proceed", () => {
    const approval = createPendingApproval("testnet");
    approval.assertActive(); // still signable before the switch

    switchNetwork("testnet", "mainnet", approval, vi.fn());

    expect(approval.cancelled).toBe(true);
    expect(() => approval.assertActive()).toThrow(ApprovalInvalidatedError);
  });

  it("does nothing when the target network is already active", () => {
    const approval = createPendingApproval("testnet");
    const onSwitch = vi.fn();

    const changed = switchNetwork("testnet", "testnet", approval, onSwitch);

    expect(changed).toBe(false);
    expect(onSwitch).not.toHaveBeenCalled();
    // No network change → the pending approval is untouched.
    expect(approval.cancelled).toBe(false);
    approval.assertActive();
  });

  it("switches normally when no approval is pending", () => {
    const onSwitch = vi.fn();
    expect(switchNetwork("testnet", "mainnet", null, onSwitch)).toBe(true);
    expect(onSwitch).toHaveBeenCalledWith("mainnet");
  });
});

describe("NetworkSwitcher", () => {
  it("invalidates a pending approval when the user switches networks", () => {
    const approval = createPendingApproval("testnet");
    const onSwitch = vi.fn();

    render(<NetworkSwitcher network="testnet" onSwitch={onSwitch} pendingApproval={approval} />);
    fireEvent.click(screen.getByRole("button", { name: "mainnet" }));

    expect(approval.cancelled).toBe(true);
    expect(onSwitch).toHaveBeenCalledWith("mainnet");
  });

  it("keeps the pending approval alive when the current network is re-selected", () => {
    const approval = createPendingApproval("testnet");
    const onSwitch = vi.fn();

    render(<NetworkSwitcher network="testnet" onSwitch={onSwitch} pendingApproval={approval} />);
    fireEvent.click(screen.getByRole("button", { name: "testnet" }));

    expect(approval.cancelled).toBe(false);
    expect(onSwitch).not.toHaveBeenCalled();
  });
});
