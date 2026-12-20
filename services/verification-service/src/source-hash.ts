import { createHash } from "node:crypto";

// Source hashing for verification submissions (idea.md §6.3; technical-doc.md
// §5.5): the deterministic-rebuild pipeline compares the submitted source
// against what was actually compiled, so the hash must be stable across
// resubmissions of functionally identical source.
//
// A leading UTF-8 byte-order-mark (EF BB BF, U+FEFF) is an encoding artifact,
// not source content — every mainstream compiler ignores it, so a file saved
// with a BOM is the same program as the same file without one. Hashing raw
// bytes would flag that resubmission as a mismatch, so the BOM is normalized
// away before hashing. Only a SINGLE leading BOM is stripped: a BOM anywhere
// else is content.

const UTF8_BOM = "\uFEFF";

/** Returns `source` without a single leading UTF-8 BOM, if present. */
export function stripUtf8Bom(source: string): string {
  return source.startsWith(UTF8_BOM) ? source.slice(UTF8_BOM.length) : source;
}

/** Lowercase hex sha256 of the source text — the canonical source hash.
 * Accepts a string or raw bytes (e.g. an uploaded archive member); bytes are
 * decoded as UTF-8 first so the BOM check applies uniformly. */
export function hashSource(source: string | Uint8Array): string {
  const text = typeof source === "string" ? source : Buffer.from(source).toString("utf8");
  return createHash("sha256").update(stripUtf8Bom(text), "utf8").digest("hex");
}
