// Multi-approver quorum tracking for policy changes (#979).
//
// Sensitive policy changes (e.g. raising a spending limit, swapping an
// approver set) require N distinct approvals out of a configured set of M
// approvers. The failure mode this module exists to prevent: ONE approver
// submitting their approval twice — a retried request after a network blip,
// a double-click, a replayed message — being counted twice toward the
// quorum, so fewer than N distinct humans actually approved.
//
// `ApprovalQuorum` records approvals keyed by approver ID: a repeat
// submission from an already-recorded approver is acknowledged as
// "duplicate" and changes NOTHING — the count only ever reflects distinct
// approvers. Approvals from IDs outside the configured approver set are
// rejected outright ("unknown-approver") and recorded nowhere.
//
// All state is in-memory and per-change: construct one quorum per pending
// policy change.

export type ApprovalSubmission =
  | { status: "recorded"; approvals: number; required: number; met: boolean }
  | { status: "duplicate"; approvals: number; required: number; met: boolean }
  | { status: "unknown-approver"; approvals: number; required: number; met: boolean };

export class ApprovalQuorum {
  private readonly approvers: ReadonlySet<string>;
  private readonly approvals = new Set<string>();

  /**
   * @param required Approvals needed for quorum (1..approverIds.length).
   * @param approverIds The configured set of eligible approver IDs.
   */
  constructor(
    private readonly required: number,
    approverIds: readonly string[],
  ) {
    if (!Number.isInteger(required) || required < 1) {
      throw new Error(`required must be a positive integer, got ${required}`);
    }
    if (required > approverIds.length) {
      throw new Error(
        `required (${required}) exceeds the approver set size (${approverIds.length})`,
      );
    }
    this.approvers = new Set(approverIds);
    if (this.approvers.size !== approverIds.length) {
      throw new Error("approverIds contains duplicates");
    }
  }

  get approvalCount(): number {
    return this.approvals.size;
  }

  get isMet(): boolean {
    return this.approvals.size >= this.required;
  }

  /** The distinct approver IDs that have approved, in submission order. */
  get approvedBy(): string[] {
    return [...this.approvals];
  }

  /**
   * Record an approval. Idempotent per approver: submitting twice yields
   * "duplicate" and never inflates the count.
   */
  submit(approverId: string): ApprovalSubmission {
    const base = {
      approvals: this.approvals.size,
      required: this.required,
      met: this.isMet,
    };
    if (!this.approvers.has(approverId)) {
      return { status: "unknown-approver", ...base };
    }
    if (this.approvals.has(approverId)) {
      return { status: "duplicate", ...base };
    }
    this.approvals.add(approverId);
    return {
      status: "recorded",
      approvals: this.approvals.size,
      required: this.required,
      met: this.isMet,
    };
  }
}
