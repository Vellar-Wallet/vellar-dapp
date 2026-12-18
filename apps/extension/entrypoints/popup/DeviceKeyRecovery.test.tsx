/**
 * Device-key recovery across a popup close/reopen (#581 recovery path).
 *
 * Extension popups are destroyed whenever focus is lost, so the recovery flow
 * can never rely on in-memory popup state: every open re-derives the screen
 * from storage + a fresh device-key check. These tests unmount the popup
 * mid-flow (re-pairing completing while it is closed) and reopen it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { DeviceKeyStatus } from "../../lib/device-key";

const storageState = new Map<string, unknown>();
const sendMessageMock = vi.fn().mockResolvedValue([]);
const checkDeviceKeyStatusMock =
  vi.fn<(...args: unknown[]) => Promise<{ status: DeviceKeyStatus }>>();

vi.mock("wxt/browser", () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => (storageState.has(key) ? { [key]: storageState.get(key) } : {}),
        set: async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) storageState.set(key, value);
        },
      },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
    runtime: { sendMessage: (message: unknown) => sendMessageMock(message) },
  },
}));

// Keep the real status type/logic out of the way: the popup only needs to know
// what the key check says on each open.
vi.mock("../../lib/device-key", () => ({
  checkDeviceKeyStatus: (...args: unknown[]) => checkDeviceKeyStatusMock(...args),
  createIdbDeviceKeyStore: () => ({}),
}));

const { App } = await import("./App");
const { STATE_KEY } = await import("../../lib/state");

const WALLET = {
  address: "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGH234567ABCDEF",
  network: "testnet" as const,
  rpcUrl: "https://soroban-testnet.stellar.org",
  keyId: "key-1",
  walletWasmHash: "hash-1",
  webAppOrigin: "https://app.vellar.test",
};

function seedPaired() {
  storageState.set(STATE_KEY, { pairedWallet: WALLET, grants: [] });
}

afterEach(() => {
  cleanup();
  storageState.clear();
  checkDeviceKeyStatusMock.mockReset();
  sendMessageMock.mockClear();
  sendMessageMock.mockResolvedValue([]);
  window.history.replaceState({}, "", "/");
});

describe("DeviceKeyRecovery across popup close/reopen", () => {
  it("shows the recovery screen, and the home screen after re-pairing completes while the popup was closed", async () => {
    seedPaired();
    checkDeviceKeyStatusMock.mockResolvedValue({ status: "load_failed" });

    const first = render(<App />);
    await waitFor(() => expect(screen.getByText("Can't load your signing key")).toBeTruthy());

    // Popup loses focus and is destroyed mid-flow...
    first.unmount();
    // ...the user re-pairs from the web app meanwhile: a healthy key now exists.
    checkDeviceKeyStatusMock.mockResolvedValue({ status: "ok" });

    render(<App />);
    await waitFor(() => expect(screen.getByText(/No dApps connected yet/)).toBeTruthy());
    expect(screen.queryByText("Can't load your signing key")).toBeNull();
  });

  it("resumes on the same recovery screen when the popup is reopened before re-pairing finishes", async () => {
    seedPaired();
    checkDeviceKeyStatusMock.mockResolvedValue({ status: "wallet_mismatch" });

    const first = render(<App />);
    await waitFor(() =>
      expect(screen.getByText("Signing key belongs to another wallet")).toBeTruthy(),
    );
    first.unmount();

    render(<App />);
    await waitFor(() =>
      expect(screen.getByText("Signing key belongs to another wallet")).toBeTruthy(),
    );
    // Not stuck blank and not bounced to first-run: the re-pair steps and the
    // way back to the web app are still offered.
    expect(screen.getByText(/Settings → Pair extension/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Vellar app" })).toBeTruthy();
    expect(screen.queryByText(/No dApps connected yet/)).toBeNull();
  });

  it("switches to a different recovery message if the key's failure mode changed while closed", async () => {
    seedPaired();
    checkDeviceKeyStatusMock.mockResolvedValue({ status: "load_failed" });

    const first = render(<App />);
    await waitFor(() => expect(screen.getByText("Can't load your signing key")).toBeTruthy());
    first.unmount();

    checkDeviceKeyStatusMock.mockResolvedValue({ status: "invalid" });
    render(<App />);
    await waitFor(() => expect(screen.getByText("Signing key needs attention")).toBeTruthy());
    expect(screen.queryByText("Can't load your signing key")).toBeNull();
  });

  it("re-checks the device key on every open instead of caching the broken status", async () => {
    seedPaired();
    checkDeviceKeyStatusMock.mockResolvedValue({ status: "invalid" });

    const first = render(<App />);
    await waitFor(() => expect(checkDeviceKeyStatusMock).toHaveBeenCalledTimes(1));
    first.unmount();

    render(<App />);
    await waitFor(() => expect(checkDeviceKeyStatusMock).toHaveBeenCalledTimes(2));
    // Always checked against the currently paired wallet.
    expect(checkDeviceKeyStatusMock.mock.calls[1]![1]).toBe(WALLET.address);
  });

  it("falls back to first-run (never recovery) if the wallet was unpaired while the popup was closed", async () => {
    seedPaired();
    checkDeviceKeyStatusMock.mockResolvedValue({ status: "load_failed" });

    const first = render(<App />);
    await waitFor(() => expect(screen.getByText("Can't load your signing key")).toBeTruthy());
    first.unmount();

    storageState.set(STATE_KEY, { grants: [] });
    checkDeviceKeyStatusMock.mockResolvedValue({ status: "missing" });

    render(<App />);
    await waitFor(() => expect(screen.queryByText("Can't load your signing key")).toBeNull());
  });
});
