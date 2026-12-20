// Source-submission path validation for the contract-verification flow
// (#961).
//
// An uploaded source archive is handed to the verification-service build
// pipeline, which extracts it on the build host. An archive entry whose path
// escapes the archive root — `../../etc/passwd`, an absolute path, a Windows
// drive/UNC path — is a path-traversal vector: extraction would write (or the
// build would read) files outside the intended source directory. The
// submission side must reject such archives BEFORE the reference is queued,
// consistent with the traversal protections the build pipeline itself applies.
//
// The check is deliberately conservative: ANY ".." path segment is rejected,
// even one that would normalize back inside the root (`a/../b`). Legitimate
// source trees never need parent references — imports inside an archive are
// relative to files, not to the archive root — so there is no legitimate
// payload this rejects.

/** Thrown when a source archive contains at least one unsafe entry path. */
export class UnsafeSourcePathError extends Error {
  readonly code = "unsafe_source_path";
  /** The offending entry paths (capped for the message; full list via `paths`). */
  readonly paths: readonly string[];

  constructor(paths: readonly string[]) {
    const shown = paths.slice(0, 5).join(", ");
    const more = paths.length > 5 ? ` (+${paths.length - 5} more)` : "";
    super(`Source archive contains ${paths.length} unsafe path(s): ${shown}${more}`);
    this.name = "UnsafeSourcePathError";
    this.paths = paths;
  }
}

const MAX_REPORTED_PATHS = 50;

/**
 * True when `path` stays inside the archive root: relative, no NUL bytes, no
 * absolute/drive/UNC prefix, and no `..` segment. Both `/` and `\` separators
 * are treated as segment boundaries so a Windows-style traversal cannot slip
 * through on a POSIX extractor (and vice versa).
 */
export function isSafeSourcePath(path: string): boolean {
  if (path.length === 0 || path.includes("\0")) return false;
  // Absolute POSIX, UNC (\\host\share), and Windows drive (C:\ or C:/) roots.
  if (path.startsWith("/") || path.startsWith("\\")) return false;
  if (/^[a-zA-Z]:[\\/]/.test(path)) return false;
  return path.split(/[\\/]+/).every((segment) => segment !== "..");
}

/** Every unsafe path in `paths`, in input order, deduplicated. */
export function findUnsafeSourcePaths(paths: Iterable<string>): string[] {
  const unsafe = new Set<string>();
  for (const path of paths) {
    if (!isSafeSourcePath(path)) unsafe.add(path);
  }
  return [...unsafe];
}

/**
 * Submission gate: throws UnsafeSourcePathError when any entry path escapes
 * the archive root. Call with the archive's entry list (or the paths an
 * upload manifest declares) before queueing the verification job.
 */
export function assertSafeSourcePaths(paths: Iterable<string>): void {
  const unsafe = findUnsafeSourcePaths(paths);
  if (unsafe.length > 0) {
    throw new UnsafeSourcePathError(unsafe.slice(0, MAX_REPORTED_PATHS));
  }
}
