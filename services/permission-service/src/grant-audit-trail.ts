// Permission-grant audit trail (#988).
//
// Compliance review needs a COMPLETE, ordered history of every grant
// lifecycle event — including the degenerate case where a grant is created
// and revoked inside the SAME logical operation (a fast re-pair that
// clears and recreates grants, an admin rollback, a superseded draft).
//
// The failure mode this module prevents: an audit writer that keys events
// by grant ID and overwrites — so "created then revoked in one transaction"
// collapses into a single record and one event silently disappears. The
// trail here is strictly APPEND-ONLY: every recorded event gets its own
// monotonically increasing sequence number and is stored independently,
// so both events of a same-transaction pair survive, in order, queryable
// per grant.
//
// Sequence numbers are assigned at record() time from a single counter —
// callers never supply them, so two events can never share a seq even when
// recorded back-to-back within one transaction.

export type GrantAuditEventType =
  | "created"
  | "updated"
  | "revoked"
  | "expired"
  | "narrowed";

export interface GrantAuditEvent {
  /** Grant this event belongs to. */
  grantId: string;
  type: GrantAuditEventType;
  /** Caller-supplied timestamp (ms epoch) — the trail does not own time. */
  atMs: number;
  /** Logical operation id, e.g. a DB transaction id or request id. Events
   * sharing a transactionId were part of the same atomic operation. */
  transactionId?: string;
  /** Free-form detail (actor, reason, previous/new capability digest…). */
  detail?: Record<string, unknown>;
}

export interface SequencedAuditEvent extends GrantAuditEvent {
  /** Monotonic sequence — total order across ALL grants and transactions. */
  seq: number;
}

export interface GrantAuditTrail {
  /** Append an event; returns it with its assigned sequence number. */
  record(event: GrantAuditEvent): SequencedAuditEvent;
  /** All events for one grant, in sequence order. */
  forGrant(grantId: string): SequencedAuditEvent[];
  /** All events, in sequence order. */
  all(): SequencedAuditEvent[];
}

export function createGrantAuditTrail(): GrantAuditTrail {
  const events: SequencedAuditEvent[] = [];
  return {
    record(event) {
      const sequenced: SequencedAuditEvent = { ...event, seq: events.length };
      events.push(sequenced);
      return sequenced;
    },
    forGrant(grantId) {
      return events.filter((e) => e.grantId === grantId);
    },
    all() {
      return [...events];
    },
  };
}
