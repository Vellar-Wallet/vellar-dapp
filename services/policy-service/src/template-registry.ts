// Policy template registry keyed by display name (#969).
//
// `templates.ts` exposes the built-in catalog keyed by `type`; this module is
// the name-keyed registry used when templates are registered dynamically
// (e.g. publisher-submitted or admin-added entries) and picked between in a
// UI. The hazard: two names that are visually IDENTICAL but encoded in
// different Unicode normalization forms — "café" precomposed (U+00E9) vs
// "cafe" + combining acute (U+0065 U+0301) — render the same yet are
// different strings. Keying by the raw name would let both coexist, and a
// user could not tell which behavior they selected.
//
// The registry therefore normalizes every name to NFC — both on register
// and on lookup — so the two spellings of "the same" name deterministically
// collide: the second registration is rejected as a conflict instead of
// silently creating a look-alike twin. Case remains significant ("Spend"
// and "spend" are genuinely different names); only canonical equivalence
// is folded.

export class TemplateNameConflictError extends Error {
  /** The NFC-normalized form of the conflicting name. */
  readonly normalizedName: string;

  constructor(normalizedName: string) {
    super(`A template named ${JSON.stringify(normalizedName.normalize("NFC"))} is already registered`);
    this.name = "TemplateNameConflictError";
    this.normalizedName = normalizedName;
  }
}

/** Canonical key for a template name: Unicode NFC. */
export function normalizeTemplateName(name: string): string {
  return name.normalize("NFC");
}

export interface NamedTemplate {
  name: string;
}

export interface TemplateRegistry<T extends NamedTemplate> {
  /** Register a template. Throws TemplateNameConflictError when another
   * entry already owns the NFC-normalized name. */
  register(template: T): T;
  /** Look up by name; the query is normalized the same way, so an NFD query
   * finds an NFC-registered template. */
  get(name: string): T | undefined;
  has(name: string): boolean;
  /** All registered templates, in registration order. */
  list(): T[];
  get size(): number;
}

export function createTemplateRegistry<T extends NamedTemplate>(): TemplateRegistry<T> {
  const byName = new Map<string, T>();
  const order: T[] = [];

  return {
    register(template) {
      const key = normalizeTemplateName(template.name);
      if (byName.has(key)) {
        throw new TemplateNameConflictError(key);
      }
      byName.set(key, template);
      order.push(template);
      return template;
    },
    get(name) {
      return byName.get(normalizeTemplateName(name));
    },
    has(name) {
      return byName.has(normalizeTemplateName(name));
    },
    list() {
      return [...order];
    },
    get size() {
      return byName.size;
    },
  };
}
