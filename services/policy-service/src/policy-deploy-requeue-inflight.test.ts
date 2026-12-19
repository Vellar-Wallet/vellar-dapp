import { describe, expect, it } from "vitest";
import { InMemoryDeployJobStore, type DeployJob } from "./policy-deploy-worker";

/** #930: a job requeued while the original attempt has not finished. */
describe("requeue while the original attempt is in flight (#930)", () => {
  const job = (id: string): DeployJob => ({
    id,
    policy_id: "policy-1",
    wallet: "wallet-1",
    network: "testnet",
    status: "pending",
    retry_count: 0,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  }) as DeployJob;

  it("does not hand the in-flight job out a second time", async () => {
    const store = new InMemoryDeployJobStore();
    store.addJob(job("original"));

    expect((await store.claim())?.id).toBe("original");
    expect(await store.claim()).toBeUndefined();
  });

  it("claims the requeued job separately, and a late original completion leaves it alone", async () => {
    const store = new InMemoryDeployJobStore();
    store.addJob(job("original"));
    await store.claim();

    store.addJob(job("requeued"));
    expect((await store.claim())?.id).toBe("requeued");

    await store.markCompleted("original", "contract-1", "tx-1");

    expect((await store.get("original"))?.status).toBe("completed");
    expect((await store.get("requeued"))?.status).toBe("in_progress");
  });
});
