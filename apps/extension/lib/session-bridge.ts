// Session bridge for the MV3 background worker (technical-doc.md §6.2B;
// issues #775/#776 document the suspension lifecycle). The worker can be
// suspended by the browser between events; on wake it must rehydrate its
// session state from persistent storage before serving dApp requests. A
// request that arrives DURING that cold-start window must never be processed
// against half-initialized state — it is queued behind the in-flight restore
// (or, equivalently, rejected retryable). This module is that seam: every
// state access goes through `withState`, which awaits the shared restore.

export class SessionBridgeNotReadyError extends Error {
  constructor() {
    super("session state is still rehydrating");
    this.name = "SessionBridgeNotReadyError";
  }
}

export interface SessionBridge<S> {
  /** Kick off (or join) the rehydration from persistent storage. Idempotent:
   * concurrent callers share ONE restore — the storage read happens once per
   * cold start, not once per queued request. Rejects if the restore fails;
   * the next call retries. */
  ensureReady(): Promise<S>;
  /** The rehydrated state. Throws SessionBridgeNotReadyError until
   * ensureReady() has resolved — there is no "half-initialized" state to
   * hand out. */
  state(): S;
  /** True once rehydration has completed. */
  isReady(): boolean;
  /** Run `fn` against the rehydrated state. Calls made while a restore is in
   * flight QUEUE behind it — they are never invoked against partial state. */
  withState<T>(fn: (state: S) => T | Promise<T>): Promise<T>;
}

export function createSessionBridge<S>(restore: () => Promise<S>): SessionBridge<S> {
  let ready = false;
  let state: S | undefined;
  let restoring: Promise<S> | undefined;

  function ensureReady(): Promise<S> {
    if (ready) return Promise.resolve(state as S);
    if (!restoring) {
      restoring = restore().then(
        (s) => {
          state = s;
          ready = true;
          return s;
        },
        (err) => {
          // Allow a later request to retry the restore — a transient storage
          // failure must not wedge the bridge forever.
          restoring = undefined;
          throw err;
        },
      );
    }
    return restoring;
  }

  return {
    ensureReady,
    state() {
      if (!ready) throw new SessionBridgeNotReadyError();
      return state as S;
    },
    isReady() {
      return ready;
    },
    async withState(fn) {
      const s = await ensureReady();
      return fn(s);
    },
  };
}
