// Add a device (passkey) signer with algorithm validation (#974).
//
// The add-device-signer flow registers a NEW WebAuthn credential, then asks
// the EXISTING connected passkey to sign the wallet's `add_signer` for it.
// The wallet verifies passkey signatures as secp256r1 — i.e. COSE algorithm
// ES256 (-7) only. Most browsers honor the ES256-only `pubKeyCredParams`,
// but some platform authenticators negotiate a different algorithm anyway.
// A credential registered under an unsupported algorithm would be accepted
// here and only fail later, at the first transaction it tries to sign —
// far from the cause. This module rejects it at registration time with a
// clear UnsupportedAuthenticatorError instead.
//
// The kit seam mirrors signer-actions.ts (RA-6): every kit call is behind a
// structural interface so the flow is unit-tested with a fake kit. The
// credential's COSE algorithm is read from the registration response's
// `publicKeyAlgorithm` (simplewebauthn RegistrationResponseJSON) — passed
// through as `algorithm` by the caller.

/** COSE algorithm identifiers the backend can verify for passkey signers. */
export const SUPPORTED_PASSKEY_ALGORITHMS: readonly number[] = [-7]; // ES256

/** Thrown when the authenticator produced a credential under an algorithm
 * the wallet cannot verify. Registration stops BEFORE add_signer is built
 * or any signature prompt appears. */
export class UnsupportedAuthenticatorError extends Error {
  /** The COSE algorithm the credential reported, if known. */
  readonly algorithm: number | undefined;

  constructor(algorithm: number | undefined) {
    super(
      algorithm === undefined
        ? "This authenticator did not report a signature algorithm and cannot be added as a device signer."
        : `This authenticator uses unsupported signature algorithm ${algorithm}; only ES256 passkeys can be added as device signers.`,
    );
    this.name = "UnsupportedAuthenticatorError";
    this.algorithm = algorithm;
  }
}

/** The shape `createKey` must return for the algorithm check to run. */
export interface CreatedDeviceKey {
  keyId: string;
  publicKey: Uint8Array;
  /** COSE algorithm (-7 = ES256) from the WebAuthn registration response.
   * Undefined when the kit could not determine it. */
  algorithm?: number;
}

export interface DeviceSignerKit {
  createKey(appName: string, userName: string): Promise<CreatedDeviceKey>;
  addSecp256r1(
    keyId: string,
    publicKey: Uint8Array,
    limits: undefined,
    store: unknown,
    expiration?: number,
  ): Promise<unknown>;
  sign(tx: unknown): Promise<unknown>;
}

export interface DeviceSignerBackend {
  submitTransaction(req: { signedXdr: string; network: string }): Promise<{ hash: string }>;
}

export interface AddDeviceSignerDeps {
  kit: DeviceSignerKit;
  backend: DeviceSignerBackend;
  network: string;
  appName: string;
  /** The SignerStore enum value for a full admin peer (Persistent). */
  signerStore: unknown;
}

/**
 * Extract the COSE algorithm from a WebAuthn registration response
 * (simplewebauthn `RegistrationResponseJSON.response.publicKeyAlgorithm`).
 * Returns undefined when the field is absent.
 */
export function publicKeyAlgorithmOf(rawResponse: unknown): number | undefined {
  const algorithm = (
    rawResponse as { response?: { publicKeyAlgorithm?: unknown } } | null | undefined
  )?.response?.publicKeyAlgorithm;
  return typeof algorithm === "number" ? algorithm : undefined;
}

/** Throws UnsupportedAuthenticatorError if `algorithm` is a reported value
 * outside SUPPORTED_PASSKEY_ALGORITHMS. An unreported algorithm is allowed:
 * the kit's pubKeyCredParams is ES256-only, so absence means "not
 * determined", not "wrong". */
export function assertSupportedPasskeyAlgorithm(algorithm: number | undefined): void {
  if (algorithm !== undefined && !SUPPORTED_PASSKEY_ALGORITHMS.includes(algorithm)) {
    throw new UnsupportedAuthenticatorError(algorithm);
  }
}

function toXdr(signed: unknown, fallback: unknown): string {
  const value = signed ?? fallback;
  return typeof value === "string" ? value : (value as { toXDR(): string }).toXDR();
}

/**
 * Register a new passkey as a device signer. Step 1 creates the credential
 * (no chain effect) and validates its algorithm. Step 2 asks the EXISTING
 * connected passkey to sign the wallet's `add_signer` for it: Persistent,
 * unlimited, non-expiring — a full admin peer, i.e. a recovery passkey. The
 * new passkey is on the account only once the returned transaction is
 * applied. An unsupported algorithm aborts after step 1 — before any
 * add_signer transaction is built or signed.
 */
export async function addDeviceSigner(
  deps: AddDeviceSignerDeps,
  label: string,
): Promise<{ hash: string; keyId: string }> {
  const created = await deps.kit.createKey(deps.appName, label);
  assertSupportedPasskeyAlgorithm(created.algorithm);

  const tx = await deps.kit.addSecp256r1(
    created.keyId,
    created.publicKey,
    undefined,
    deps.signerStore,
    undefined,
  );
  const signed = await deps.kit.sign(tx);
  const { hash } = await deps.backend.submitTransaction({
    signedXdr: toXdr(signed, tx),
    network: deps.network,
  });
  return { hash, keyId: created.keyId };
}
