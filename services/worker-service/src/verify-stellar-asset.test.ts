import { describe, expect, it, vi } from "vitest";
import { runVerification, type RunVerificationDeps, type VerificationJobInput } from "./verify";
import { ArtifactResolveError } from "./resolver";

/** #926: the deployed contract is a Stellar Asset Contract, so there is no wasm. */
describe("verification of a Stellar Asset Contract (#926)", () => {
  it("fails permanently without attempting a build", async () => {
    const build = vi.fn();
    const deps = {
      resolver: {
        resolveDeployedHash: vi
          .fn()
          .mockRejectedValue(new ArtifactResolveError("contract is a Stellar asset", "not_wasm")),
      },
      executor: { build },
    } as unknown as RunVerificationDeps;
    const job = {
      contractId: "CAA",
      sourceType: "repo",
      toolchainVersion: "21.0",
    } as VerificationJobInput;

    const outcome = await runVerification(job, deps);

    expect(outcome.status).toBe("failed");
    expect(outcome.statusDetail).toBe("Could not resolve the deployed contract (not_wasm).");
    expect(outcome.isRetryable).toBe(false);
    expect(outcome.retryDelayMs).toBeUndefined();
    expect(outcome.deployedHash).toBeUndefined();
    expect(outcome.outputHash).toBeUndefined();
    expect(build).not.toHaveBeenCalled();
  });
});
