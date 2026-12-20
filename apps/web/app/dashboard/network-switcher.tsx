"use client";

import type { Network } from "@vellar/types";

// Network switcher (testnet/mainnet) for the dashboard (#962).
//
// Switching networks while a passkey approval for a pending transaction is
// open must INVALIDATE that approval: the transaction under review was built
// (prepared XDR, fee, network passphrase) for the OLD network, and letting
// the modal complete would sign/submit it against a network it was never
// built for. The switcher therefore cancels the pending approval BEFORE
// reporting the new network, and PendingApproval.assertActive() gives the
// approve handler a hard stop if it is invoked anyway (e.g. a queued click).

const NETWORKS: readonly Network[] = ["testnet", "mainnet"];

/**
 * A pending passkey approval bound to the network its transaction was built
 * for. Create one when the approval modal opens; the network switcher (or
 * any network change) calls `cancel()`, after which `assertActive()` throws
 * so a stale approve can never proceed.
 */
export interface PendingApproval {
  readonly network: Network;
  readonly cancelled: boolean;
  cancel(): void;
  /** Throws once cancelled — call from the approve path before signing. */
  assertActive(): void;
}

export class ApprovalInvalidatedError extends Error {
  constructor() {
    super("The pending approval was invalidated by a network switch.");
    this.name = "ApprovalInvalidatedError";
  }
}

export function createPendingApproval(network: Network): PendingApproval {
  let cancelled = false;
  return {
    network,
    get cancelled() {
      return cancelled;
    },
    cancel() {
      cancelled = true;
    },
    assertActive() {
      if (cancelled) throw new ApprovalInvalidatedError();
    },
  };
}

/**
 * Switch to `next`, invalidating `pendingApproval` first when one is open.
 * Returns true when the network actually changed. Extracted from the
 * component so the ordering guarantee (cancel BEFORE switch) is testable
 * without a DOM.
 */
export function switchNetwork(
  current: Network,
  next: Network,
  pendingApproval: PendingApproval | null | undefined,
  onSwitch: (network: Network) => void,
): boolean {
  if (next === current) return false;
  // Invalidate first: the approval must be dead before the new network is
  // active, so no code path can observe "new network + live old approval".
  pendingApproval?.cancel();
  onSwitch(next);
  return true;
}

export function NetworkSwitcher({
  network,
  onSwitch,
  pendingApproval,
}: {
  network: Network;
  onSwitch: (network: Network) => void;
  pendingApproval?: PendingApproval | null;
}) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Network">
      {NETWORKS.map((n) => (
        <button
          key={n}
          type="button"
          aria-pressed={n === network}
          onClick={() => switchNetwork(network, n, pendingApproval, onSwitch)}
          className={
            n === network
              ? "rounded-md bg-[var(--lp-accent,#0a0)] px-2.5 py-1 text-xs font-medium text-white"
              : "rounded-md px-2.5 py-1 text-xs text-[var(--lp-ink-soft,#555)] hover:bg-black/5"
          }
        >
          {n}
        </button>
      ))}
    </div>
  );
}
