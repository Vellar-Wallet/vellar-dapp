"use client";

import { useEffect, useState } from "react";
import { Eyebrow, LpActionButton } from "@/app/landing/ui";

// Notification preferences settings card (#976).
//
// Categories can be toggled freely while editing, but SAVE must send only
// what actually changed: toggling a category off and back on within the
// same session is a no-op and must not produce an API call (or a spurious
// preference-changed audit entry). `notificationPreferencesDiff` is the
// pure rule; the card disables Save whenever the diff is empty and passes
// only the changed keys to `onSave`.

export interface NotificationPreferences {
  securityAlerts: boolean;
  transactionConfirmations: boolean;
  marketingUpdates: boolean;
}

export const NOTIFICATION_PREFERENCE_LABELS: Record<keyof NotificationPreferences, string> = {
  securityAlerts: "Security alerts",
  transactionConfirmations: "Transaction confirmations",
  marketingUpdates: "Product updates",
};

/**
 * The subset of `current` that differs from `saved`. An empty object means
 * "nothing to save" — callers must skip the request entirely.
 */
export function notificationPreferencesDiff(
  saved: NotificationPreferences,
  current: NotificationPreferences,
): Partial<NotificationPreferences> {
  const diff: Partial<NotificationPreferences> = {};
  for (const key of Object.keys(NOTIFICATION_PREFERENCE_LABELS) as Array<
    keyof NotificationPreferences
  >) {
    if (current[key] !== saved[key]) {
      diff[key] = current[key];
    }
  }
  return diff;
}

export function NotificationPreferencesCard({
  initial,
  onSave,
}: {
  /** Last-saved preferences — the baseline the diff is measured against. */
  initial: NotificationPreferences;
  /** Called with ONLY the changed keys. Not called when nothing changed. */
  onSave: (changes: Partial<NotificationPreferences>) => void | Promise<void>;
}) {
  const [saved, setSaved] = useState(initial);
  const [current, setCurrent] = useState(initial);
  const [saving, setSaving] = useState(false);

  // Resync when the parent round-trips new server state.
  useEffect(() => {
    setSaved(initial);
    setCurrent(initial);
  }, [initial]);

  const diff = notificationPreferencesDiff(saved, current);
  const dirty = Object.keys(diff).length > 0;

  function toggle(key: keyof NotificationPreferences) {
    setCurrent((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function save() {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      // Only the changed keys go over the wire — never the whole object.
      await onSave(diff);
      // Adopt the edit as the new baseline so the diff resets to empty.
      setSaved(current);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-xl border border-[var(--border,#e5e7eb)] p-5">
      <Eyebrow>Notifications</Eyebrow>
      <h2 className="mt-1 text-lg font-semibold">Notification preferences</h2>
      <p className="mt-1 text-sm opacity-70">
        Choose which notifications Vellar sends you. Changes apply when you save.
      </p>
      <ul className="mt-4 space-y-3">
        {(Object.keys(NOTIFICATION_PREFERENCE_LABELS) as Array<
          keyof NotificationPreferences
        >).map((key) => (
          <li key={key} className="flex items-center justify-between">
            <label htmlFor={`notif-${key}`} className="text-sm">
              {NOTIFICATION_PREFERENCE_LABELS[key]}
            </label>
            <input
              id={`notif-${key}`}
              type="checkbox"
              checked={current[key]}
              onChange={() => toggle(key)}
            />
          </li>
        ))}
      </ul>
      <div className="mt-4 flex items-center gap-3">
        <LpActionButton onClick={save} disabled={!dirty || saving}>
          {saving ? "Saving…" : "Save preferences"}
        </LpActionButton>
        {!dirty && <span className="text-xs opacity-60">No changes</span>}
      </div>
    </section>
  );
}
