import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  notificationPreferencesDiff,
  NotificationPreferencesCard,
  type NotificationPreferences,
} from "./notification-preferences";

// landing/ui pulls next/link; stub the two primitives the card uses.
vi.mock("@/app/landing/ui", () => ({
  Eyebrow: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LpActionButton: ({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...rest}>{children}</button>
  ),
}));

const INITIAL: NotificationPreferences = {
  securityAlerts: true,
  transactionConfirmations: true,
  marketingUpdates: false,
};

describe("notificationPreferencesDiff", () => {
  it("returns only the changed keys", () => {
    expect(
      notificationPreferencesDiff(INITIAL, {
        ...INITIAL,
        securityAlerts: false,
        marketingUpdates: true,
      }),
    ).toEqual({ securityAlerts: false, marketingUpdates: true });
  });

  it("returns an empty diff when nothing changed", () => {
    expect(notificationPreferencesDiff(INITIAL, { ...INITIAL })).toEqual({});
  });
});

describe("NotificationPreferencesCard (#976)", () => {
  it("toggle off then back on is a no-op: save stays disabled, onSave never fires", async () => {
    const onSave = vi.fn();
    render(<NotificationPreferencesCard initial={INITIAL} onSave={onSave} />);

    const checkbox = screen.getByLabelText("Security alerts");
    const saveButton = screen.getByRole("button", { name: "Save preferences" });

    // Save starts disabled — nothing changed yet.
    expect((saveButton as HTMLButtonElement).disabled).toBe(true);

    // Toggle off, then back on — net effect zero.
    fireEvent.click(checkbox);
    expect((saveButton as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(checkbox);

    // Back to the saved state: diff is empty again, so no API call is possible.
    expect((saveButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(saveButton);
    await waitFor(() => expect(onSave).not.toHaveBeenCalled());
  });

  it("sends only the changed keys when there is a real change", async () => {
    const onSave = vi.fn();
    render(<NotificationPreferencesCard initial={INITIAL} onSave={onSave} />);

    fireEvent.click(screen.getByLabelText("Marketing updates"));
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({ marketingUpdates: true }),
    );
  });
});
