"use client";

// Multi-wallet switcher with per-wallet pending-approval badges (#990).
//
// Users managing several wallets see a badge on each wallet that has a
// pending policy approval. The failure mode: badge state leaking across a
// switch — e.g. clicking wallet B (which has a pending approval) leaving
// the UI still showing/routing wallet A's approval, or the badge reading
// from the previously active wallet's state.
//
// This component keeps badge data PER WALLET (keyed by wallet id) and, on
// switch, routes to THAT wallet's pending approval when one exists —
// passing the target wallet's own approval count/id, never the previous
// wallet's. `onSwitch` always fires with the target wallet; `onPendingApproval`
// additionally fires only when the TARGET wallet has pending approvals.

export interface WalletSummary {
  id: string;
  /** Display label, e.g. "Personal" / "Treasury". */
  label: string;
  /** Short address for display. */
  address: string;
  /** Number of pending policy approvals on THIS wallet. */
  pendingApprovals: number;
}

export interface MultiWalletSwitcherProps {
  wallets: readonly WalletSummary[];
  activeWalletId: string;
  /** Called with the target wallet id on every switch. */
  onSwitch: (walletId: string) => void;
  /**
   * Called when the switch TARGET has pending approvals — the parent routes
   * the user to that wallet's approval screen. Receives the target wallet's
   * OWN pending count, never another wallet's.
   */
  onPendingApproval?: (wallet: WalletSummary) => void;
}

export function MultiWalletSwitcher({
  wallets,
  activeWalletId,
  onSwitch,
  onPendingApproval,
}: MultiWalletSwitcherProps) {
  function select(wallet: WalletSummary) {
    if (wallet.id === activeWalletId) return; // re-selecting active is a no-op
    onSwitch(wallet.id);
    if (wallet.pendingApprovals > 0) {
      onPendingApproval?.(wallet);
    }
  }

  return (
    <nav aria-label="Wallets" className="flex flex-col gap-1">
      {wallets.map((wallet) => {
        const active = wallet.id === activeWalletId;
        return (
          <button
            key={wallet.id}
            type="button"
            aria-current={active ? "true" : undefined}
            onClick={() => select(wallet)}
            className="flex items-center justify-between rounded-lg px-3 py-2 text-left"
          >
            <span>
              <span className="block text-sm font-medium">{wallet.label}</span>
              <span className="block text-xs opacity-60">{wallet.address}</span>
            </span>
            {wallet.pendingApprovals > 0 && (
              <span
                data-testid={`pending-badge-${wallet.id}`}
                className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-semibold text-black"
              >
                {wallet.pendingApprovals} pending
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
