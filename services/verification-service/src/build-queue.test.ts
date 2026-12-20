import { describe, expect, it, vi } from "vitest";
import { createGracefulBuildQueue, type BuildQueueStore } from "./build-queue";

/** In-memory store mirroring pg-queue semantics: claim flips a submitted job
 * to "building"; release flips it back; complete/fail are terminal. */
function makeStore(initial: string[] = []) {
  const jobs = new Map<string, "submitted" | "building" | "completed" | "failed">();
  for (const id of initial) jobs.set(id, "submitted");
  const released: string[] = [];

  const store: BuildQueueStore = {
    claim: vi.fn(async (workerId: string) => {
      for (const [id, status] of jobs) {
        if (status === "submitted") {
          jobs.set(id, "building");
          return { recordId: id };
        }
      }
      return null;
    }),
    complete: vi.fn(async (recordId: string) => {
      if (jobs.get(recordId) === "building") {
        jobs.set(recordId, "completed");
        return true;
      }
      return false;
    }),
    release: vi.fn(async (recordId: string) => {
      if (jobs.get(recordId) === "building") {
        jobs.set(recordId, "submitted");
        released.push(recordId);
      }
    }),
    fail: vi.fn(async (recordId: string) => {
      jobs.set(recordId, "failed");
    }),
  };
  return { store, jobs, released };
}

describe("createGracefulBuildQueue (#970)", () => {
  it("leaves queued (never-claimed) jobs claimable across a shutdown", async () => {
    const { store, jobs } = makeStore(["job-queued"]);
    const queue = createGracefulBuildQueue({ store, workerId: "w1" });

    // SIGTERM arrives BEFORE the worker ever claims the job.
    await queue.shutdown();

    // The queued job was never touched: still submitted, and a restarted
    // worker's claim picks it up cleanly.
    expect(jobs.get("job-queued")).toBe("submitted");
    expect(store.release).not.toHaveBeenCalled();

    const restarted = createGracefulBuildQueue({ store, workerId: "w2" });
    await expect(restarted.claim()).resolves.toEqual({ recordId: "job-queued" });
    expect(jobs.get("job-queued")).toBe("building");
  });

  it("releases in-flight claims back to submitted on shutdown", async () => {
    const { store, jobs, released } = makeStore(["job-a", "job-b"]);
    const queue = createGracefulBuildQueue({ store, workerId: "w1" });

    await queue.claim(); // job-a → building
    await queue.claim(); // job-b → building
    expect(jobs.get("job-a")).toBe("building");

    const result = await queue.shutdown();
    expect(result).toEqual({ released: 2, releaseFailures: 0 });
    expect(released.sort()).toEqual(["job-a", "job-b"]);
    expect(jobs.get("job-a")).toBe("submitted");
    expect(jobs.get("job-b")).toBe("submitted");
  });

  it("stops claiming new work once shutdown begins", async () => {
    const { store } = makeStore(["job-1", "job-2"]);
    const queue = createGracefulBuildQueue({ store, workerId: "w1" });

    await queue.claim(); // takes job-1
    await queue.shutdown();

    expect(queue.isShuttingDown()).toBe(true);
    // job-2 is still queued; this worker must not pick it up mid-shutdown.
    await expect(queue.claim()).resolves.toBeNull();
    expect(store.claim).toHaveBeenCalledTimes(1);
  });

  it("does not release jobs that already completed or failed", async () => {
    const { store, jobs } = makeStore(["done", "bad", "active"]);
    const queue = createGracefulBuildQueue({ store, workerId: "w1" });

    await queue.claim(); // done → building
    await queue.complete("done");
    await queue.claim(); // bad → building
    await queue.fail("bad", "build error");
    await queue.claim(); // active → building

    const result = await queue.shutdown();
    expect(result.released).toBe(1);
    expect(jobs.get("done")).toBe("completed");
    expect(jobs.get("bad")).toBe("failed");
    expect(jobs.get("active")).toBe("submitted");
  });

  it("contains a release failure and still releases the rest", async () => {
    const { store } = makeStore(["stuck", "fine"]);
    const queue = createGracefulBuildQueue({ store, workerId: "w1" });
    await queue.claim();
    await queue.claim();

    const realRelease = store.release;
    store.release = vi.fn(async (recordId: string) => {
      if (recordId === "stuck") throw new Error("db gone");
      return realRelease(recordId);
    });

    const result = await queue.shutdown();
    expect(result).toEqual({ released: 1, releaseFailures: 1 });
  });
});
