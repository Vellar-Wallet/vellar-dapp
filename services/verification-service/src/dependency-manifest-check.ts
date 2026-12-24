// Cargo.toml dependency manifest reproducibility check.
//
// As part of contract verification build reproducibility, we inspect a
// submitted contract's Cargo.toml for dependency patterns that weaken
// reproducibility (such as dependencies pinned to a git commit revision
// rather than a published crates.io version). These are legitimate patterns,
// so they are surfaced as explicit caveats on the verification result rather
// than silently treated as equivalent to a versioned crates.io dependency or
// failing with an unclear build error.

export type DependencyCaveatCode = "git_rev_pinned" | "git_unpinned" | "path_dependency";

export interface DependencyCaveat {
  code: DependencyCaveatCode;
  dependency: string;
  section: string;
  message: string;
  gitUrl?: string;
  rev?: string;
}

export interface DependencyManifestCheckResult {
  /** True when the manifest is syntactically valid and contains no blocking errors. */
  valid: boolean;
  /** Reproducibility caveats detected in the manifest. */
  caveats: DependencyCaveat[];
  /** Blocking parse or validation error, present only when valid is false. */
  error?: string;
}

const DEPENDENCY_SECTION_RE =
  /^(?:(?:workspace\.)?(?:dependencies|dev-dependencies|build-dependencies)|target\..+\.(?:dependencies|dev-dependencies|build-dependencies))$/;

const DEPENDENCY_SUBTABLE_RE =
  /^((?:workspace\.)?(?:dependencies|dev-dependencies|build-dependencies)|target\..+\.(?:dependencies|dev-dependencies|build-dependencies))\.([^.\s]+)$/;

/** Strip a trailing TOML `#` comment outside of single/double-quoted strings. */
function stripComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDouble && ch === "\\") {
      escaped = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === "#") {
      return line.slice(0, i);
    }
  }
  return line;
}

/** Unquote a TOML basic ("...") or literal ('...') string value. */
function unquote(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return undefined;
}

/** Split a comma-separated list inside an inline table, respecting quotes and brackets. */
function splitInlineEntries(body: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let bracketDepth = 0;
  let braceDepth = 0;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (inDouble && ch === "\\") {
      current += ch;
      escaped = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      current += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === "[") bracketDepth++;
      else if (ch === "]") bracketDepth--;
      else if (ch === "{") braceDepth++;
      else if (ch === "}") braceDepth--;
      else if (ch === "," && bracketDepth === 0 && braceDepth === 0) {
        if (current.trim().length > 0) parts.push(current.trim());
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim().length > 0) parts.push(current.trim());
  return parts;
}

/** Parse a TOML inline table `{ k = v, ... }` into a flat key->string map for string fields. */
function parseInlineTable(raw: string): Record<string, string> | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return null;
  }
  const inner = trimmed.slice(1, -1).trim();
  const result: Record<string, string> = {};
  if (inner.length === 0) return result;

  for (const entry of splitInlineEntries(inner)) {
    const eqIdx = entry.indexOf("=");
    if (eqIdx === -1) return null;
    const key = entry.slice(0, eqIdx).trim();
    const val = entry.slice(eqIdx + 1).trim();
    if (!key) return null;
    const unquoted = unquote(val);
    result[key] = unquoted ?? val;
  }
  return result;
}

function evaluateDependencyFields(
  dependency: string,
  section: string,
  fields: Record<string, string>,
): DependencyCaveat | undefined {
  if (fields.git) {
    if (fields.rev) {
      return {
        code: "git_rev_pinned",
        dependency,
        section,
        gitUrl: fields.git,
        rev: fields.rev,
        message:
          `Dependency "${dependency}" is pinned to git revision "${fields.rev}" (${fields.git}) ` +
          "rather than a published crates.io version; build reproducibility depends on the " +
          "referenced repository remaining available and unchanged.",
      };
    }
    return {
      code: "git_unpinned",
      dependency,
      section,
      gitUrl: fields.git,
      message:
        `Dependency "${dependency}" references git repository (${fields.git}) without a pinned ` +
        "commit revision (rev); builds may not be reproducible if the remote ref moves.",
    };
  }

  if (fields.path && !fields.version) {
    return {
      code: "path_dependency",
      dependency,
      section,
      message:
        `Dependency "${dependency}" uses a local path ("${fields.path}") without a published ` +
        "crates.io version; reproducibility requires the referenced path to be bundled.",
    };
  }

  return undefined;
}

/**
 * Inspect a submitted Cargo.toml manifest for dependency reproducibility caveats.
 *
 * - Published crates.io versioned dependencies produce no caveats.
 * - Git dependencies pinned to a `rev` are valid but flagged with `git_rev_pinned`.
 * - Git dependencies without a `rev` are valid but flagged with `git_unpinned`.
 * - Local `path` dependencies without a `version` are valid but flagged with `path_dependency`.
 * - Empty or syntactically malformed manifests return `{ valid: false, error, caveats: [] }`.
 */
export function checkCargoManifest(cargoToml: string): DependencyManifestCheckResult {
  if (typeof cargoToml !== "string" || cargoToml.trim().length === 0) {
    return {
      valid: false,
      caveats: [],
      error: "Cargo.toml manifest is empty.",
    };
  }

  const caveats: DependencyCaveat[] = [];
  const lines = cargoToml.split(/\r?\n/);

  let currentSection: string | undefined;
  let activeSubtable:
    { section: string; dependency: string; fields: Record<string, string> } | undefined;

  const flushSubtable = () => {
    if (!activeSubtable) return;
    const caveat = evaluateDependencyFields(
      activeSubtable.dependency,
      activeSubtable.section,
      activeSubtable.fields,
    );
    if (caveat) caveats.push(caveat);
    activeSubtable = undefined;
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const cleaned = stripComment(lines[i] ?? "").trim();
    if (cleaned.length === 0) continue;

    // Section header: [section] or [[array-of-tables]]
    if (cleaned.startsWith("[")) {
      flushSubtable();

      const isArrayTable = cleaned.startsWith("[[") && cleaned.endsWith("]]");
      const isTable = !isArrayTable && cleaned.endsWith("]");
      if (!isArrayTable && !isTable) {
        return {
          valid: false,
          caveats: [],
          error: `Malformed TOML section header at line ${lineNo}.`,
        };
      }

      const header = (isArrayTable ? cleaned.slice(2, -2) : cleaned.slice(1, -1)).trim();
      if (header.length === 0) {
        return {
          valid: false,
          caveats: [],
          error: `Empty TOML section header at line ${lineNo}.`,
        };
      }

      const subMatch = DEPENDENCY_SUBTABLE_RE.exec(header);
      if (subMatch) {
        currentSection = undefined;
        activeSubtable = {
          section: subMatch[1]!,
          dependency: subMatch[2]!,
          fields: {},
        };
      } else if (DEPENDENCY_SECTION_RE.test(header)) {
        currentSection = header;
      } else {
        currentSection = undefined;
      }
      continue;
    }

    // Key = value line inside a dependency subtable or dependency section.
    if (!activeSubtable && !currentSection) continue;

    const eqIdx = cleaned.indexOf("=");
    if (eqIdx === -1) {
      return {
        valid: false,
        caveats: [],
        error: `Malformed TOML entry at line ${lineNo}: expected key = value.`,
      };
    }

    const key = cleaned.slice(0, eqIdx).trim();
    const rawVal = cleaned.slice(eqIdx + 1).trim();

    if (activeSubtable) {
      const unquoted = unquote(rawVal);
      activeSubtable.fields[key] = unquoted ?? rawVal;
      continue;
    }

    if (currentSection) {
      // Inline table dependency: foo = { git = "...", rev = "..." }
      if (rawVal.startsWith("{")) {
        const fields = parseInlineTable(rawVal);
        if (!fields) {
          return {
            valid: false,
            caveats: [],
            error: `Malformed inline table for dependency "${key}" at line ${lineNo}.`,
          };
        }
        const caveat = evaluateDependencyFields(key, currentSection, fields);
        if (caveat) caveats.push(caveat);
      }
      // Standard string version dependency (e.g. soroban-sdk = "21.0.0") needs no caveat.
    }
  }

  flushSubtable();

  return {
    valid: true,
    caveats,
  };
}
