import { describe, expect, it, vi } from "vitest";
import {
  sendDormancyWarning,
  type ContactMethod,
  type DormancyNotifier,
} from "./dormancy-notification";

const WARNING = { accountId: "GABC", message: "Your account will be merged soon." };

const VERIFIED_EMAIL: ContactMethod = {
  type: "email",
  address: "owner@example.com",
  verified: true,
};
const UNVERIFIED_EMAIL: ContactMethod = {
  type: "email",
  address: "maybe@example.com",
  verified: false,
};

function notifierThatSucceeds(): DormancyNotifier & { send: ReturnType<typeof vi.fn> } {
  return { send: vi.fn(async () => {}) };
}

describe("sendDormancyWarning (#981)", () => {
  it("sends via the verified contact and reports sent", async () => {
    const notifier = notifierThatSucceeds();
    const result = await sendDormancyWarning(WARNING, [VERIFIED_EMAIL], notifier);
    expect(result).toEqual({ status: "sent", channel: VERIFIED_EMAIL });
    expect(notifier.send).toHaveBeenCalledWith(VERIFIED_EMAIL, WARNING);
  });

  it("skips unverified contacts and uses the first verified one", async () => {
    const sms: ContactMethod = { type: "sms", address: "+1555", verified: true };
    const notifier = notifierThatSucceeds();
    const result = await sendDormancyWarning(
      WARNING,
      [UNVERIFIED_EMAIL, sms],
      notifier,
    );
    expect(result.status).toBe("sent");
    expect(notifier.send).toHaveBeenCalledWith(sms, WARNING);
  });

  it("reports no_verified_contact — never a silent success — when nothing is verified", async () => {
    const notifier = notifierThatSucceeds();
    const result = await sendDormancyWarning(WARNING, [UNVERIFIED_EMAIL], notifier);
    expect(result).toEqual({ status: "no_verified_contact", accountId: "GABC" });
    expect(notifier.send).not.toHaveBeenCalled();
  });

  it("reports no_verified_contact when the account has no contacts at all", async () => {
    const notifier = notifierThatSucceeds();
    const result = await sendDormancyWarning(WARNING, [], notifier);
    expect(result.status).toBe("no_verified_contact");
    expect(notifier.send).not.toHaveBeenCalled();
  });

  it("reports send_failed when delivery errors — the warning did not arrive", async () => {
    const notifier: DormancyNotifier = {
      send: vi.fn(async () => {
        throw new Error("smtp 550 mailbox unavailable");
      }),
    };
    const result = await sendDormancyWarning(WARNING, [VERIFIED_EMAIL], notifier);
    expect(result).toMatchObject({
      status: "send_failed",
      accountId: "GABC",
      error: "smtp 550 mailbox unavailable",
    });
  });
});
