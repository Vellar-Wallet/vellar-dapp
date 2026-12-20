import { describe, expect, it } from "vitest";
import type { PermissionGrant } from "@vellar/provider-sdk";
import {
  addGrant,
  clearPairedWallet,
  loadState,
  MAX_PAIRED_ORIGINS,
  PairedOriginLimitError,
  revokeGrant,
  setPairedWallet,
  type KeyValueStore,
} from "./state";

function memoryKv(initial?: Record<string, unknown>): KeyValueStore {
  const map = new Map<string, unknown>(Object.entries(initial ?? {}));
  return {
    async get(key) {
      return map.get(key);
    },
    async set(key, value) {
      map.set(key, value);
    },
  };
}

const grant: PermissionGrant = {
  origin: "https://dapp.example",
  accountId: "CABC",
  network: "testnet",
  capabilities: ["connect", "view_address", "sign"],
  grantedAt: "2026-07-16T10:00:00.000Z",
};

describe("loadState", () => {
  it("returns empty state for fresh storage", async () => {
    await expect(loadState(memoryKv())).resolves.toEqual({ grants: [] });
  });

  it("returns empty state for corrupt storage instead of crashing", async () => {
    const kv = memoryKv({ "vela.extension.state": { grants: "nonsense" } });
    await expect(loadState(kv)).resolves.toEqual({ grants: [] });
  });

  it("applies defaults independently when storage is only partially initialized", async () => {
    const kv = memoryKv({
      "vela.extension.state": { grants: [grant] },
    });

    await expect(loadState(kv)).resolves.toEqual({
      grants: [grant],
    });
  });
  it("returns empty state when storage itself throws", async () => {
    const kv: KeyValueStore = {
      get: async () => {
        throw new Error("storage broken");
      },
      set: async () => {},
    };
    await expect(loadState(kv)).resolves.toEqual({ grants: [] });
  });
});

describe("pairing", () => {
  it("stores the paired wallet", async () => {
    const kv = memoryKv();
    await setPairedWallet(kv, {
      address: "CABC",
      network: "testnet",
      rpcUrl: "https://rpc.test",
      keyId: "key-1",
      walletWasmHash: "ab".repeat(32),
    });
    const state = await loadState(kv);
    expect(state.pairedWallet).toEqual({
      address: "CABC",
      network: "testnet",
      rpcUrl: "https://rpc.test",
      keyId: "key-1",
      walletWasmHash: "ab".repeat(32),
    });
  });

  it("pairing a different wallet wipes grants for the old one", async () => {
    const kv = memoryKv();
    await setPairedWallet(kv, {
      address: "CABC",
      network: "testnet",
      rpcUrl: "https://rpc.test",
      keyId: "key-1",
      walletWasmHash: "ab".repeat(32),
    });
    await addGrant(kv, grant);
    await setPairedWallet(kv, {
      address: "COTHER",
      network: "testnet",
      rpcUrl: "https://rpc.test",
      keyId: "key-1",
      walletWasmHash: "ab".repeat(32),
    });
    expect((await loadState(kv)).grants).toEqual([]);
  });

  it("re-pairing the same wallet keeps grants", async () => {
    const kv = memoryKv();
    await setPairedWallet(kv, {
      address: "CABC",
      network: "testnet",
      rpcUrl: "https://rpc.test",
      keyId: "key-1",
      walletWasmHash: "ab".repeat(32),
    });
    await addGrant(kv, grant);
    await setPairedWallet(kv, {
      address: "CABC",
      network: "testnet",
      rpcUrl: "https://rpc.test",
      keyId: "key-1",
      walletWasmHash: "ab".repeat(32),
    });
    expect((await loadState(kv)).grants).toHaveLength(1);
  });

  it("round-trips the webAppOrigin and tolerates its absence (older pairings)", async () => {
    const kv = memoryKv();
    await setPairedWallet(kv, {
      address: "CABC",
      network: "testnet",
      rpcUrl: "https://rpc.test",
      keyId: "key-1",
      walletWasmHash: "ab".repeat(32),
      webAppOrigin: "http://localhost:3000",
    });
    expect((await loadState(kv)).pairedWallet?.webAppOrigin).toBe("http://localhost:3000");

    // Absent field (pre-existing pairing) still parses.
    await setPairedWallet(kv, {
      address: "CABC",
      network: "testnet",
      rpcUrl: "https://rpc.test",
      keyId: "key-1",
      walletWasmHash: "ab".repeat(32),
    });
    expect((await loadState(kv)).pairedWallet?.webAppOrigin).toBeUndefined();
  });

  it("two rapid setPairedWallet calls with different addresses end in the SECOND call's state (#955)", async () => {
    // The first call's storage write is held open so both calls are
    // in-flight simultaneously — the interleaving a fast re-pair flow can
    // produce. Mutations are serialized per store, so the second call's
    // load→save runs only after the first commits, and the persisted wallet
    // is deterministically the second call's, never a partial interleaving.
    const map = new Map<string, unknown>();
    let setCalls = 0;
    let releaseFirstSet: (() => void) | undefined;
    const kv: KeyValueStore = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        setCalls += 1;
        if (setCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstSet = resolve;
          });
        }
        map.set(key, value);
      },
    };

    const walletA = {
      address: "CABC",
      network: "testnet" as const,
      rpcUrl: "https://rpc.test",
      keyId: "key-1",
      walletWasmHash: "ab".repeat(32),
    };
    const walletB = { ...walletA, address: "COTHER" };

    const first = setPairedWallet(kv, walletA);
    const second = setPairedWallet(kv, walletB);
    // Let the first call reach its (blocked) storage write before releasing it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    releaseFirstSet?.();
    await Promise.all([first, second]);

    const state = await loadState(kv);
    expect(state.pairedWallet?.address).toBe("COTHER");
  });

  it("clearPairedWallet removes wallet and grants", async () => {
    const kv = memoryKv();
    await setPairedWallet(kv, {
      address: "CABC",
      network: "testnet",
      rpcUrl: "https://rpc.test",
      keyId: "key-1",
      walletWasmHash: "ab".repeat(32),
    });
    await addGrant(kv, grant);
    await clearPairedWallet(kv);
    await expect(loadState(kv)).resolves.toEqual({ grants: [] });
  });
});

describe("grants", () => {
  it("adds and replaces grants per origin+network", async () => {
    const kv = memoryKv();
    await addGrant(kv, grant);
    await addGrant(kv, { ...grant, capabilities: ["connect"] });
    const state = await loadState(kv);
    expect(state.grants).toHaveLength(1);
    expect(state.grants[0]?.capabilities).toEqual(["connect"]);
  });

  it("keeps grants for the same origin on different networks separate", async () => {
    const kv = memoryKv();
    await addGrant(kv, grant);
    await addGrant(kv, { ...grant, network: "mainnet" });
    expect((await loadState(kv)).grants).toHaveLength(2);
  });

  it("revokes and reports whether anything was removed", async () => {
    const kv = memoryKv();
    await addGrant(kv, grant);
    await expect(revokeGrant(kv, "https://dapp.example", "testnet")).resolves.toBe(true);
    await expect(revokeGrant(kv, "https://dapp.example", "testnet")).resolves.toBe(false);
    expect((await loadState(kv)).grants).toEqual([]);
  });
});

// #579: an explicit, configurable ceiling on distinct paired dApp origins.
describe("paired-origin limit (#579)", () => {
  function originGrant(i: number): PermissionGrant {
    return { ...grant, origin: `https://dapp-${i}.example` };
  }

  it("the last allowed pairing (exactly reaching the limit) still succeeds", async () => {
    const kv = memoryKv();
    for (let i = 0; i < MAX_PAIRED_ORIGINS; i++) {
      await addGrant(kv, originGrant(i));
    }
    const state = await loadState(kv);
    expect(state.grants).toHaveLength(MAX_PAIRED_ORIGINS);
  });

  it("pairing one more ORIGIN past the limit throws PairedOriginLimitError", async () => {
    const kv = memoryKv();
    for (let i = 0; i < MAX_PAIRED_ORIGINS; i++) {
      await addGrant(kv, originGrant(i));
    }
    await expect(addGrant(kv, originGrant(MAX_PAIRED_ORIGINS))).rejects.toBeInstanceOf(
      PairedOriginLimitError,
    );
    // Rejected pairing must not have been persisted.
    expect((await loadState(kv)).grants).toHaveLength(MAX_PAIRED_ORIGINS);
  });

  it("at the limit, granting a NEW network for an ALREADY-paired origin is never blocked", async () => {
    const kv = memoryKv();
    for (let i = 0; i < MAX_PAIRED_ORIGINS; i++) {
      await addGrant(kv, originGrant(i));
    }
    // origin-0 is already paired (testnet); adding mainnet for the SAME origin
    // doesn't add a new distinct origin, so it must not be blocked by the limit.
    await expect(addGrant(kv, { ...originGrant(0), network: "mainnet" })).resolves.toBeUndefined();
    expect((await loadState(kv)).grants).toHaveLength(MAX_PAIRED_ORIGINS + 1);
  });

  it("at the limit, replacing the grant for an already-paired origin+network is never blocked", async () => {
    const kv = memoryKv();
    for (let i = 0; i < MAX_PAIRED_ORIGINS; i++) {
      await addGrant(kv, originGrant(i));
    }
    await expect(
      addGrant(kv, { ...originGrant(0), capabilities: ["connect"] }),
    ).resolves.toBeUndefined();
    const state = await loadState(kv);
    expect(state.grants).toHaveLength(MAX_PAIRED_ORIGINS);
    expect(state.grants.find((g) => g.origin === originGrant(0).origin)?.capabilities).toEqual([
      "connect",
    ]);
  });

  it("the error message suggests unpairing an unused origin", async () => {
    const kv = memoryKv();
    for (let i = 0; i < MAX_PAIRED_ORIGINS; i++) {
      await addGrant(kv, originGrant(i));
    }
    await expect(addGrant(kv, originGrant(MAX_PAIRED_ORIGINS))).rejects.toThrow(/unpair/i);
  });

  // #815: setPairedWallet wipes grants when the address changes. The origin
  // count lives in those grants, so a re-pair to a new wallet must reset the
  // ceiling for that wallet instead of inheriting the old wallet's full list.
  const wallet = {
    address: "CABC",
    network: "testnet" as const,
    rpcUrl: "https://rpc.test",
    keyId: "key-1",
    walletWasmHash: "ab".repeat(32),
  };

  it("re-pairing a different wallet resets the count to zero (#815)", async () => {
    const kv = memoryKv();
    await setPairedWallet(kv, wallet);
    for (let i = 0; i < MAX_PAIRED_ORIGINS; i++) {
      await addGrant(kv, originGrant(i));
    }
    expect((await loadState(kv)).grants).toHaveLength(MAX_PAIRED_ORIGINS);

    await setPairedWallet(kv, { ...wallet, address: "COTHER" });
    expect((await loadState(kv)).grants).toEqual([]);

    // The new wallet starts fresh, so a previously rejected origin fits.
    await expect(addGrant(kv, originGrant(MAX_PAIRED_ORIGINS))).resolves.toBeUndefined();
    expect((await loadState(kv)).grants).toHaveLength(1);
  });

  it("re-pairing the SAME wallet keeps the limit and the grants (#815)", async () => {
    const kv = memoryKv();
    await setPairedWallet(kv, wallet);
    for (let i = 0; i < MAX_PAIRED_ORIGINS; i++) {
      await addGrant(kv, originGrant(i));
    }

    await setPairedWallet(kv, { ...wallet });
    expect((await loadState(kv)).grants).toHaveLength(MAX_PAIRED_ORIGINS);
    await expect(addGrant(kv, originGrant(MAX_PAIRED_ORIGINS))).rejects.toBeInstanceOf(
      PairedOriginLimitError,
    );
    expect((await loadState(kv)).grants).toHaveLength(MAX_PAIRED_ORIGINS);
  });
});
