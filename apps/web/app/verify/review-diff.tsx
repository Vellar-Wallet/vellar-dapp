"use client";

import { useMemo } from "react";

// Verification review diff (#975).
//
// The review step shows what changed between a new submission and the
// previously verified source. For a contract's FIRST-EVER verification
// there is no previous source — `previousSource` is null/undefined. The
// view must then render the new source directly with a clear
// first-verification indicator, not an empty or broken diff that assumes
// a prior version always exists.

export type DiffLine =
  | { type: "same"; text: string }
  | { type: "added"; text: string }
  | { type: "removed"; text: string };

/**
 * Minimal line diff via LCS. Returns the full annotated sequence — enough
 * for a review view; not a patch format.
 */
export function diffLines(previous: string, next: string): DiffLine[] {
  const a = previous.split("\n");
  const b = next.split("\n");
  const m = a.length;
  const n = b.length;

  // LCS lengths table.
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i]![j] =
        a[i] === b[j]
          ? dp[i + 1]![j + 1]! + 1
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: "same", text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      out.push({ type: "removed", text: a[i]! });
      i++;
    } else {
      out.push({ type: "added", text: b[j]! });
      j++;
    }
  }
  while (i < m) out.push({ type: "removed", text: a[i++]! });
  while (j < n) out.push({ type: "added", text: b[j++]! });
  return out;
}

const LINE_CLASS: Record<DiffLine["type"], string> = {
  same: "",
  added: "bg-green-100 text-green-900",
  removed: "bg-red-100 text-red-900 line-through",
};

export function ReviewDiff({
  previousSource,
  newSource,
}: {
  /** Previously verified source, or null/undefined for first verification. */
  previousSource: string | null | undefined;
  newSource: string;
}) {
  const isFirstVerification = previousSource == null;
  const lines = useMemo(
    () =>
      isFirstVerification
        ? newSource.split("\n").map((text): DiffLine => ({ type: "added", text }))
        : diffLines(previousSource, newSource),
    [isFirstVerification, previousSource, newSource],
  );

  return (
    <section aria-label="Source diff" className="rounded-lg border p-4">
      {isFirstVerification ? (
        <p className="mb-3 rounded bg-blue-50 px-3 py-2 text-sm text-blue-900">
          First verification — no previously verified source to compare against.
          Showing the submitted source in full.
        </p>
      ) : (
        <p className="mb-3 text-sm opacity-70">
          Changes from the previously verified source.
        </p>
      )}
      <pre className="overflow-x-auto text-xs leading-5">
        {lines.map((line, idx) => (
          <div key={idx} className={LINE_CLASS[line.type]}>
            <span className="mr-2 inline-block w-4 select-none opacity-50">
              {line.type === "added" ? "+" : line.type === "removed" ? "-" : " "}
            </span>
            {line.text}
          </div>
        ))}
      </pre>
    </section>
  );
}
