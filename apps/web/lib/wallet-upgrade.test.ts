import { describe, expect, it, vi } from "vitest";
import {
  createWalletUpgradeActions,
  WalletAlreadyCurrentError,
  walletUpgradeErrorMessage,
} from "./wallet-upgrade";

const TARGET = "ab".repeat(32);
const OLD = "cd".repeat(32);

function makeDeps(currentHash: string, targetWasmHash = TARGET) {
  const tx = { toXDR: () => "built-xdr" };
  const kit = {
    upgrade: vi.fn().mockResolvedValue(tx),
    sign: vi.fn().mockResolvedValue("signed-xdr"),
  };
  const backend = { submitTransaction: vi.fn().mockResolvedValue({ hash: "tx-hash" }) };
  const readWalletWasmHash = vi.fn().mockResolvedValue(currentHash);
  const actions = createWalletUpgradeActions({
    kit,
    backend,
    network: "testnet",
    targetWasmHash,
    readWalletWasmHash,
  });
  return { actions, kit, backend, readWalletWasmHash };
}

describe("wallet upgrade (#907)", () => {
  it("builds, signs and submits upgrade(target) when the wallet is behind", async () => {
    const { actions, kit, backend } = makeDeps(OLD);

    const result = await actions.upgrade("CWALLET");

    expect(kit.upgrade).toHaveBeenCalledOnce();
    expect(Buffer.from(kit.upgrade.mock.calls[0]![0] as Uint8Array).toString("hex")).toBe(TARGET);
    expect(kit.sign).toHaveBeenCalledOnce();
    expect(backend.submitTransaction).toHaveBeenCalledWith({
      signedXdr: "signed-xdr",
      network: "testnet",
    });
    expect(result).toEqual({ hash: "tx-hash", fromWasmHash: OLD, toWasmHash: TARGET });
  });

  it("is a no-op when the on-chain hash already matches: no passkey prompt, no submission", async () => {
    const { actions, kit, backend } = makeDeps(TARGET);

    await expect(actions.upgrade("CWALLET")).rejects.toBeInstanceOf(WalletAlreadyCurrentError);

    // kit.sign is the ONLY passkey prompt — it must never run for a no-op.
    expect(kit.upgrade).not.toHaveBeenCalled();
    expect(kit.sign).not.toHaveBeenCalled();
    expect(backend.submitTransaction).not.toHaveBeenCalled();
  });

  it("treats a differently-cased or 0x-prefixed on-chain hash as already current", async () => {
    for (const current of [TARGET.toUpperCase(), `0x${TARGET}`, ` ${TARGET.toUpperCase()}\n`]) {
      const { actions, kit, backend } = makeDeps(current);
      await expect(actions.upgrade("CWALLET")).rejects.toBeInstanceOf(WalletAlreadyCurrentError);
      expect(kit.sign).not.toHaveBeenCalled();
      expect(backend.submitTransaction).not.toHaveBeenCalled();
    }
  });

  it("re-reads the chain on every attempt, so a stale UI that upgraded elsewhere becomes a no-op", async () => {
    const { actions, kit, readWalletWasmHash } = makeDeps(OLD);
    // First read: behind. Another tab then completes the upgrade; second read: current.
    readWalletWasmHash.mockResolvedValueOnce(OLD).mockResolvedValueOnce(TARGET);

    await actions.upgrade("CWALLET");
    await expect(actions.upgrade("CWALLET")).rejects.toBeInstanceOf(WalletAlreadyCurrentError);

    expect(readWalletWasmHash).toHaveBeenCalledTimes(2);
    expect(kit.sign).toHaveBeenCalledTimes(1);
  });

  it("reports the no-op with the unchanged, user-facing message", async () => {
    const { actions } = makeDeps(TARGET);
    const err = await actions.upgrade("CWALLET").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(WalletAlreadyCurrentError);
    expect((err as Error).message).toContain(TARGET);
    expect(walletUpgradeErrorMessage(err, "fallback")).toBe(
      "Your wallet is already on the latest version. Nothing was changed.",
    );
  });

  it("does not submit when the user cancels the passkey prompt", async () => {
    const { actions, kit, backend } = makeDeps(OLD);
    kit.sign.mockRejectedValue(new Error("NotAllowedError"));

    await expect(actions.upgrade("CWALLET")).rejects.toThrow("NotAllowedError");
    expect(backend.submitTransaction).not.toHaveBeenCalled();
  });

  it("rejects an invalid pinned target hash up front", () => {
    expect(() => makeDeps(OLD, "not-a-hash")).toThrow(/valid wasm hash/);
  });
});
