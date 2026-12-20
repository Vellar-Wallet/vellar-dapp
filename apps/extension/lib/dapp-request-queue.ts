// dApp request queue with deterministic stale-request handling (#991).
//
// The background worker holds pending dApp requests awaiting user approval
// via the popup. The hazard: the user CLOSES the popup without responding,
// leaving request R1 pending, and the same dApp immediately sends a NEW,
// DIFFERENT request R2. What happens to R1 must be deterministic — if it
// lingers, a later popup session could approve a request the user thinks
// was abandoned; if it's silently dropped, the dApp hangs forever.
//
// The rule this module implements: closing the popup ABANDONS the pending
// request — it is expired with an explicit "popup closed" error response
// to the dApp (never left approvable). A subsequent request from the same
// dApp is independent and queues normally. `respond` to an already-expired
// id is a no-op that cannot resurrect it — a stale request can never be
// approved after abandonment.

export interface QueuedRequest {
  id: string;
  origin: string;
  /** Opaque request payload forwarded to the popup. */
  request: unknown;
}

export type QueueResolution =
  | { status: "pending" }
  | { status: "approved"; result: unknown }
  | { status: "rejected"; error: string }
  | { status: "expired"; reason: "popup_closed" | "superseded" };

export interface DappRequestQueueDeps {
  /** Deliver a resolution back to the requesting dApp (content-script
   * postMessage / runtime message). */
  respond(requestId: string, resolution: Exclude<QueueResolution, { status: "pending" }>): void;
}

export class DappRequestQueue {
  private readonly pending = new Map<string, QueuedRequest>();
  /** Ids that were abandoned — respond() to them is a permanent no-op. */
  private readonly expired = new Set<string>();

  constructor(private readonly deps: DappRequestQueueDeps) {}

  /** Enqueue a request awaiting user approval. Returns its queue id. */
  enqueue(request: Omit<QueuedRequest, "id"> & { id?: string }): string {
    const id = request.id ?? crypto.randomUUID();
    this.pending.set(id, { ...request, id });
    return id;
  }

  /** The currently pending request, if any (the popup shows one at a time). */
  current(): QueuedRequest | undefined {
    return this.pending.values().next().value;
  }

  /**
   * The popup was closed without answering. Every pending request is
   * expired with an explicit error to the dApp — deterministic, never
   * left approvable.
   */
  popupClosed(): void {
    for (const [id] of this.pending) {
      this.expire(id, "popup_closed");
    }
  }

  /**
   * User responded. Only a still-pending id resolves; expired/superseded/
   * unknown ids are no-ops — a stale request can never be approved.
   */
  respond(requestId: string, resolution: { approved: boolean; result?: unknown; error?: string }): void {
    const entry = this.pending.get(requestId);
    if (!entry) return; // expired, superseded, or unknown — no-op
    this.pending.delete(requestId);
    this.deps.respond(requestId, resolution.approved
      ? { status: "approved", result: resolution.result }
      : { status: "rejected", error: resolution.error ?? "user rejected" });
  }

  /**
   * A newer request from the same origin+method supersedes an older pending
   * one: the old entry is expired (not silently dropped) and the dApp is
   * told, deterministically.
   */
  supersede(requestId: string): void {
    this.expire(requestId, "superseded");
  }

  isPending(requestId: string): boolean {
    return this.pending.has(requestId);
  }

  private expire(requestId: string, reason: "popup_closed" | "superseded"): void {
    if (!this.pending.delete(requestId)) return;
    this.expired.add(requestId);
    this.deps.respond(requestId, { status: "expired", reason });
  }
}
