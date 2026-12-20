import { describe, expect, it, vi } from "vitest";
import {
  addDeviceSigner,
  assertSupportedPasskeyAlgorithm,
  publicKeyAlgorithmOf,
  UnsupportedAuthenticatorError,
  type AddDeviceSignerDeps,
  type DeviceSignerKit,
} from "./add-device-signer";

const KEY_ID = "dGVzdC1rZXktaWQ";
const PUBLIC_KEY = new Uint8Array(65).fill(0x04);
const SIGNED_XDR = "signed-xdr-envelope";

function makeDeps(overrides: {
  algorithm?: number;
  kit?: Partial<DeviceSignerKit>;
} = {}): { deps: AddDeviceSignerDeps; kit: DeviceSignerKit } {
  const kit: DeviceSignerKit = {
    createKey: vi.fn(async () => ({
      keyId: KEY_ID,
      publicKey: PUBLIC_KEY,
      algorithm: overrides.algorithm,
    })),
    addSecp256r1: vi.fn(async () => ({ tx: "unsigned" })),
    sign: vi.fn(async () => SIGNED_XDR),
    ...overrides.kit,
  };
  const deps: AddDeviceSignerDeps = {
    kit,
    backend: { submitTransaction: vi.fn(async () => ({ hash: "tx-hash" })) },
    network: "testnet",
    appName: "Vellar",
    signerStore: { Persistent: true },
  };
  return { deps, kit };
}

describe("publicKeyAlgorithmOf", () => {
  it("reads publicKeyAlgorithm from a registration response", () => {
    expect(
      publicKeyAlgorithmOf({ response: { publicKeyAlgorithm: -7 } }),
    ).toBe(-7);
  });

  it("returns undefined for missing or malformed responses", () => {
    expect(publicKeyAlgorithmOf(undefined)).toBeUndefined();
    expect(publicKeyAlgorithmOf({})).toBeUndefined();
    expect(publicKeyAlgorithmOf({ response: {} })).toBeUndefined();
    expect(publicKeyAlgorithmOf({ response: { publicKeyAlgorithm: "-7" } })).toBeUndefined();
  });
});

describe("assertSupportedPasskeyAlgorithm", () => {
  it("accepts ES256 (-7)", () => {
    expect(() => assertSupportedPasskeyAlgorithm(-7)).not.toThrow();
  });

  it("rejects reported unsupported algorithms", () => {
    for (const alg of [-8, 1, -257, 0]) {
      expect(() => assertSupportedPasskeyAlgorithm(alg)).toThrow(
        UnsupportedAuthenticatorError,
      );
    }
  });

  it("allows an unreported algorithm (ES256-only pubKeyCredParams)", () => {
    expect(() => assertSupportedPasskeyAlgorithm(undefined)).not.toThrow();
  });
});

describe("addDeviceSigner", () => {
  it("happy path: registers, adds the signer, signs and submits", async () => {
    const { deps, kit } = makeDeps({ algorithm: -7 });
    const result = await addDeviceSigner(deps, "My Passport");

    expect(kit.createKey).toHaveBeenCalledWith("Vellar", "My Passport");
    expect(kit.addSecp256r1).toHaveBeenCalledWith(
      KEY_ID,
      PUBLIC_KEY,
      undefined,
      deps.signerStore,
      undefined,
    );
    expect(kit.sign).toHaveBeenCalledTimes(1);
    expect(deps.backend.submitTransaction).toHaveBeenCalledWith({
      signedXdr: SIGNED_XDR,
      network: "testnet",
    });
    expect(result).toEqual({ hash: "tx-hash", keyId: KEY_ID });
  });

  it("rejects an unsupported algorithm before any add_signer is built", async () => {
    const { deps, kit } = makeDeps({ algorithm: -8 }); // EdDSA credential

    await expect(addDeviceSigner(deps, "Bad Authenticator")).rejects.toMatchObject({
      name: "UnsupportedAuthenticatorError",
      algorithm: -8,
    });

    // The failure surfaces at REGISTRATION: no signer transaction was built,
    // no passkey prompt ran, nothing was submitted.
    expect(kit.addSecp256r1).not.toHaveBeenCalled();
    expect(kit.sign).not.toHaveBeenCalled();
    expect(deps.backend.submitTransaction).not.toHaveBeenCalled();
  });

  it("proceeds when the credential reports no algorithm", async () => {
    const { deps } = makeDeps({}); // algorithm undefined
    await expect(addDeviceSigner(deps, "Unknown Alg")).resolves.toMatchObject({
      hash: "tx-hash",
    });
  });

  it("propagates a createKey failure without touching the chain path", async () => {
    const { deps, kit } = makeDeps({
      kit: {
        createKey: vi.fn(async () => {
          throw new Error("user cancelled");
        }),
      },
    });
    await expect(addDeviceSigner(deps, "Cancelled")).rejects.toThrow("user cancelled");
    expect(kit.addSecp256r1).not.toHaveBeenCalled();
  });
});
