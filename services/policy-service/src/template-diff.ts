import { canonicalize } from "./templates";

// Diffing between versions of the same policy template (idea.md §6.2): shows
// what changed when a policy is resubmitted or a template schemaVersion
// advances. JSON object key order carries no meaning in a PolicyDefinition —
// {"a":1,"b":2} and {"b":2,"a":1} are the same policy — so the comparison is
// structural: keys are compared as a set, and only leaf values that actually
// differ are reported. Array order DOES matter (allowlists are ordered input,
// not maps), so arrays compare index-by-index.

export interface TemplateDiffEntry {
  /** Dot-separated path to the differing value ("limits.daily" etc.). */
  path: string;
  before: unknown;
  after: unknown;
}

export interface TemplateDiff {
  /** True when the two definitions are semantically identical — a pure
   * field reordering produces an empty diff, not a spurious change. */
  identical: boolean;
  differences: TemplateDiffEntry[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function walk(before: unknown, after: unknown, path: string, out: TemplateDiffEntry[]): void {
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of [...keys].sort()) {
      const childPath = path ? `${path}.${key}` : key;
      if (!(key in before)) {
        out.push({ path: childPath, before: undefined, after: after[key] });
      } else if (!(key in after)) {
        out.push({ path: childPath, before: before[key], after: undefined });
      } else {
        walk(before[key], after[key], childPath, out);
      }
    }
    return;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const len = Math.max(before.length, after.length);
    for (let i = 0; i < len; i++) {
      const childPath = `${path}[${i}]`;
      if (i >= before.length) {
        out.push({ path: childPath, before: undefined, after: after[i] });
      } else if (i >= after.length) {
        out.push({ path: childPath, before: before[i], after: undefined });
      } else {
        walk(before[i], after[i], childPath, out);
      }
    }
    return;
  }
  // Leaf (or type-mismatched container): identical only when their canonical
  // serializations match — canonicalize already sorts object keys, so two
  // leaves differing only in key order land here equal.
  if (canonicalize(before) !== canonicalize(after)) {
    out.push({ path: path || "(root)", before, after });
  }
}

/** Structural diff of two policy template definitions. Key order is
 * insignificant; array order and leaf values are significant. */
export function diffTemplateDefinitions(before: unknown, after: unknown): TemplateDiff {
  // Fast path: canonical equality covers pure reorderings (and anything else
  // the walk would find identical) without allocating entries.
  if (canonicalize(before) === canonicalize(after)) {
    return { identical: true, differences: [] };
  }
  const differences: TemplateDiffEntry[] = [];
  walk(before, after, "", differences);
  return { identical: differences.length === 0, differences };
}
