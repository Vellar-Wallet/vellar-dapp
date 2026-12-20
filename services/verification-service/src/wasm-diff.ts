// WASM binary diff for verification submissions: compares a submitted build
// artifact against the on-chain deployed wasm and reports whether they match,
// or exactly where they diverge. Byte-for-byte identity is the default — but
// toolchains embed INERT metadata in custom sections (build timestamps,
// producer versions) that cannot affect execution: the wasm spec defines
// custom sections as having no semantic effect on instantiation, and the
// Soroban host never reads them. Callers may name such sections via
// `inertCustomSections`; differences confined to those sections are reported
// as an effective match, while ANY difference in executable sections or in a
// custom section NOT declared inert is a real mismatch.
//
// This is intentionally stricter than "parse and compare semantics": it does
// not try to prove a section is inert — the caller declares which section
// names are safe to ignore, and everything else must be byte-identical and
// in the same order.

export class WasmDiffError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WasmDiffError";
  }
}

export interface WasmDiffOptions {
  /** Names of custom sections whose CONTENT may differ without affecting the
   * verdict (e.g. "producers", "build_timestamp"). A section present in one
   * binary but absent in the other is still a structural difference — only
   * content within a section present in BOTH is ignored. Default: none —
   * pure byte-for-byte comparison. */
  inertCustomSections?: readonly string[];
}

export interface WasmDiffResult {
  /** True when the binaries are identical, or differ only inside custom
   * sections named in `inertCustomSections`. */
  match: boolean;
  /** Human-readable description of each difference found (empty on match). */
  differences: string[];
}

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];
const WASM_VERSION = [0x01, 0x00, 0x00, 0x00];

interface WasmSectionView {
  id: number;
  name?: string;
  /** Full section bytes including id+size header — used for byte comparison. */
  raw: Uint8Array;
  /** Section payload (after id/size; after the name for custom sections). */
  payload: Uint8Array;
}

function readU32Leb(bytes: Uint8Array, offset: number, what: string): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;
  for (let i = 0; i < 5; i++) {
    if (pos >= bytes.length) throw new WasmDiffError(`truncated LEB128 in ${what}`);
    const byte = bytes[pos++]!;
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value: result >>> 0, next: pos };
    shift += 7;
  }
  throw new WasmDiffError(`overlong LEB128 in ${what}`);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function parseWasm(bytes: Uint8Array, label: string): WasmSectionView[] {
  if (bytes.length < 8) throw new WasmDiffError(`${label}: too short to be a wasm module`);
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== WASM_MAGIC[i]) throw new WasmDiffError(`${label}: bad wasm magic`);
    if (bytes[i + 4] !== WASM_VERSION[i]) throw new WasmDiffError(`${label}: unsupported wasm version`);
  }

  const sections: WasmSectionView[] = [];
  let pos = 8;
  while (pos < bytes.length) {
    const sectionStart = pos;
    const id = bytes[pos++]!;
    const size = readU32Leb(bytes, pos, `${label} section size`);
    pos = size.next;
    const end = pos + size.value;
    if (end > bytes.length) throw new WasmDiffError(`${label}: section overruns the module`);

    let name: string | undefined;
    let payloadStart = pos;
    if (id === 0) {
      // Custom section: payload begins with a name (vec(byte)).
      const nameLen = readU32Leb(bytes, pos, `${label} custom section name length`);
      const nameStart = nameLen.next;
      const nameEnd = nameStart + nameLen.value;
      if (nameEnd > end) throw new WasmDiffError(`${label}: custom section name overruns the section`);
      name = new TextDecoder().decode(bytes.subarray(nameStart, nameEnd));
      payloadStart = nameEnd;
    }

    sections.push({
      id,
      name,
      raw: bytes.slice(sectionStart, end),
      payload: bytes.slice(payloadStart, end),
    });
    pos = end;
  }
  return sections;
}

/** Compare two wasm binaries. Returns { match: true } when they are
 * byte-identical, or when every difference is confined to the CONTENT of
 * custom sections named in opts.inertCustomSections (present in both).
 * Section ORDER and PRESENCE are always significant. Throws WasmDiffError on
 * malformed input — an unparseable binary is a caller bug, not a mismatch. */
export function diffWasm(a: Uint8Array, b: Uint8Array, opts: WasmDiffOptions = {}): WasmDiffResult {
  const inert = new Set(opts.inertCustomSections ?? []);
  const sa = parseWasm(a, "submitted");
  const sb = parseWasm(b, "deployed");

  const differences: string[] = [];
  const len = Math.max(sa.length, sb.length);
  for (let i = 0; i < len; i++) {
    const xa = sa[i];
    const xb = sb[i];
    if (!xa || !xb) {
      const present = (xa ?? xb)!;
      const label =
        present.id === 0 ? `custom section "${present.name}"` : `section id ${present.id}`;
      differences.push(`${label} present only in ${xa ? "submitted" : "deployed"} wasm`);
      continue;
    }
    if (xa.id !== xb.id) {
      differences.push(`section ${i}: id ${xa.id} vs ${xb.id}`);
      continue;
    }
    const isInertCustom =
      xa.id === 0 && xa.name !== undefined && xa.name === xb.name && inert.has(xa.name);
    if (!isInertCustom && !bytesEqual(xa.raw, xb.raw)) {
      const label = xa.id === 0 ? `custom section "${xa.name}"` : `section id ${xa.id}`;
      differences.push(`${label} differs`);
    }
  }

  return { match: differences.length === 0, differences };
}
