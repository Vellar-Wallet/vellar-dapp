// Dormancy warning notification (#981).
//
// Before a cleanup action is finalized, the account owner must be warned —
// the whole point of the dormancy flow is that it's reversible right up
// until the warning has actually reached them. An account with NO verified
// contact method cannot receive that warning through the normal channel,
// and proceeding anyway would let an automated cleanup finalize against an
// owner who was never told.
//
// `sendDormancyWarning` therefore has three explicit outcomes:
//
//  - "sent": a verified contact channel accepted the warning.
//  - "no_verified_contact": the account has no verified email/other channel.
//    This is surfaced as a first-class result — NOT an error to swallow and
//    NOT a silent success. Callers must block the automated cleanup path or
//    flag the account for manual review; treating it as "sent" is the bug
//    this module exists to prevent.
//  - "send_failed": a verified channel exists but delivery errored. Also not
//    a success — the warning did not arrive.
//
// Only VERIFIED contacts are eligible: an unverified address on file is not
// proof the owner can be reached, so it does not count.

export interface ContactMethod {
  /** Delivery channel, e.g. "email", "sms". */
  type: string;
  /** Destination address/handle. */
  address: string;
  /** True only when the owner proved control of this contact method. */
  verified: boolean;
}

export interface DormancyWarning {
  accountId: string;
  /** Human-readable warning text delivered to the contact. */
  message: string;
}

export type DormancyNotificationResult =
  | { status: "sent"; channel: ContactMethod }
  | { status: "no_verified_contact"; accountId: string }
  | { status: "send_failed"; accountId: string; channel: ContactMethod; error: string };

export interface DormancyNotifier {
  /** Deliver the warning via the given verified contact. Throws on failure. */
  send(contact: ContactMethod, warning: DormancyWarning): Promise<void>;
}

/**
 * Attempt to deliver the dormancy warning. Picks the first VERIFIED contact
 * (input order is the caller's priority). Never reports success unless a
 * send actually completed.
 */
export async function sendDormancyWarning(
  warning: DormancyWarning,
  contacts: readonly ContactMethod[],
  notifier: DormancyNotifier,
): Promise<DormancyNotificationResult> {
  const verified = contacts.find((c) => c.verified);
  if (!verified) {
    return { status: "no_verified_contact", accountId: warning.accountId };
  }
  try {
    await notifier.send(verified, warning);
    return { status: "sent", channel: verified };
  } catch (error) {
    return {
      status: "send_failed",
      accountId: warning.accountId,
      channel: verified,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
