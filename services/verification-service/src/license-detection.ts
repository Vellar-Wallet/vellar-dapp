// SPDX license detection for submitted source (#986).
//
// Verification results display the detected license next to the contract.
// A multi-file submission can legitimately contain DIFFERENT SPDX
// identifiers — e.g. the contract file is Apache-2.0 while a vendored
// dependency carries MIT. "Pick whichever file was scanned first" is
// arbitrary and can misreport the contract's own license.
//
// `detectLicenses` therefore has defined behavior:
//
//  - Every file's SPDX identifier is detected independently.
//  - The result reports ALL distinct licenses found (sorted for
//    determinism) — never silently drops a second license.
//  - `primary` is the license of the PRIMARY file (the entrypoint /
//    contract file, defaulting to the first file in the submission) —
//    the one displayed as "the" license, since it's the code being
//    verified. `all` preserves the full picture for transparency.
//  - Files without a detectable SPDX id contribute nothing; a submission
//    with no identifiers reports `primary: undefined, all: []`.

export interface SourceFile {
  /** Repo-relative path, e.g. "src/lib.rs". */
  path: string;
  content: string;
}

export interface LicenseDetection {
  /** SPDX id of the primary file, if it declares one. */
  primary: string | undefined;
  /** Every distinct SPDX id found across all files, sorted. */
  all: string[];
  /** Per-file detections for transparency. */
  files: Array<{ path: string; spdx: string | undefined }>;
}

/** Well-formed SPDX identifiers we recognize: `LicenseRef-` custom ids and
 * `A-Za-z0-9.+-` license-list expressions are both allowed through — the
 * detector's job is extraction, not validation against the SPDX catalog. */
const SPDX_ID = /^[A-Za-z0-9][A-Za-z0-9.+-]*(?:\s+(?:OR|AND|WITH)\s+[A-Za-z0-9][A-Za-z0-9.+-]*)*$/;

const MARKER_PATTERNS: RegExp[] = [
  /SPDX-License-Identifier:\s*(.+)/i, // comment-style header
  /license[_-]?\s*[:=]\s*["']([^"']+)["']/i, // package/license files
];

/** Extract the SPDX id declared in a single file's text, if any. */
export function detectSpdxId(content: string): string | undefined {
  for (const pattern of MARKER_PATTERNS) {
    const match = pattern.exec(content);
    if (match?.[1]) {
      const id = match[1].trim();
      if (SPDX_ID.test(id)) return id;
    }
  }
  return undefined;
}

/**
 * Detect licenses across a multi-file submission.
 *
 * @param files The submitted source files (order = submission order).
 * @param primaryPath Optional path of the entrypoint/contract file; the
 *   `primary` license is taken from it. Defaults to the first file.
 */
export function detectLicenses(
  files: readonly SourceFile[],
  primaryPath?: string,
): LicenseDetection {
  const perFile = files.map((f) => ({ path: f.path, spdx: detectSpdxId(f.content) }));
  const all = [...new Set(perFile.map((f) => f.spdx).filter((s): s is string => !!s))].sort();

  const primaryFile =
    perFile.find((f) => f.path === primaryPath) ?? perFile[0];

  return {
    primary: primaryFile?.spdx,
    all,
    files: perFile,
  };
}
