import type { CleanupPlan } from "@vellar/types";
import { walletConfig } from "./config";

// Cleanup wizard data layer (technical-doc.md §7.7; decisions.md option A).
// Kept UI-free so the wizard components stay purely presentational.

export interface CleanupStep {
  title: string;
  description: string;
  xdr: string;
  hash: string;
}

export const ACCOUNT_NOT_FOUND_CODE = "account_not_found";

export class LifecycleApiError extends Error {
  readonly status: number;
  readonly plan?: CleanupPlan;
  readonly code?: string;

  constructor(message: string, status: number, plan?: CleanupPlan, code?: string) {
    super(message);
    this.name = "LifecycleApiError";
    this.status = status;
    this.plan = plan;
    this.code = code;
  }
}

/**
 * The account no longer exists by the time the request reaches the backend
 * (for example, another wallet merged it away moments earlier). Kept distinct
 * from a blocked plan or any other 4xx/5xx cleanup failure so the wizard can
 * show a clear account-not-found state.
 */
export class AccountNotFoundError extends LifecycleApiError {
  constructor(message = "Account not found. It may already have been merged away.") {
    super(message, 404, undefined, ACCOUNT_NOT_FOUND_CODE);
    this.name = "AccountNotFoundError";
  }
}

export function isAccountNotFoundError(error: unknown): error is AccountNotFoundError {
  return error instanceof AccountNotFoundError;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${walletConfig().apiUrl}/lifecycle/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    plan?: CleanupPlan;
  };
  if (!res.ok) {
    if (res.status === 404 && payload.error === ACCOUNT_NOT_FOUND_CODE) {
      throw new AccountNotFoundError();
    }
    throw new LifecycleApiError(
      payload.message ?? payload.error ?? `Request failed (${res.status})`,
      res.status,
      payload.plan,
      payload.error,
    );
  }
  return payload as T;
}

export function planCleanup(
  accountId: string,
  destination: string,
): Promise<{ plan: CleanupPlan }> {
  return post("plan", { accountId, destination });
}

export function executeCleanup(
  accountId: string,
  destination: string,
): Promise<{ steps: CleanupStep[]; plan: CleanupPlan }> {
  return post("execute", { accountId, destination });
}

export function buildMerge(accountId: string, destination: string): Promise<{ step: CleanupStep }> {
  return post("merge", { accountId, destination });
}

/** Stellar Laboratory transaction-signer link for an unsigned XDR. */
export function labSignUrl(xdr: string): string {
  const network = walletConfig().network === "mainnet" ? "public" : "test";
  return `https://laboratory.stellar.org/#txsigner?xdr=${encodeURIComponent(xdr)}&network=${network}`;
}

/**
 * Watches Horizon until the transaction hash appears (auto-advance for the
 * wizard). Resolves true when seen, false when the deadline passes — the UI
 * offers "keep waiting".
 */
export async function watchTransaction(
  hash: string,
  options: { timeoutMs?: number; intervalMs?: number; cancelled?: () => boolean } = {},
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  const intervalMs = options.intervalMs ?? 4_000;
  const deadline = Date.now() + timeoutMs;
  const base = walletConfig().horizonUrl.replace(/\/+$/, "");

  for (;;) {
    if (options.cancelled?.()) return false;
    const res = await fetch(`${base}/transactions/${hash}`).catch(() => undefined);
    if (res?.ok) return true;
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
