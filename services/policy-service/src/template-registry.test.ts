import { describe, expect, it } from "vitest";
import {
  createTemplateRegistry,
  normalizeTemplateName,
  TemplateNameConflictError,
} from "./template-registry";

// "café" in NFC (single code point U+00E9) vs NFD (e + combining acute U+0301).
// They render identically but are different UTF-16 strings — exactly the
// look-alike pair the registry must not allow to coexist (#969).
const NFC_CAFE = "caf\u00e9"; // é precomposed (U+00E9)
const NFD_CAFE = "cafe\u0301"; // e + combining acute (U+0301)

describe("normalizeTemplateName", () => {
  it("folds canonically-equivalent spellings to the same key", () => {
    expect(normalizeTemplateName(NFD_CAFE)).toBe(normalizeTemplateName(NFC_CAFE));
    expect(NFD_CAFE).not.toBe(NFC_CAFE); // sanity: the inputs really differ
  });
});

describe("createTemplateRegistry", () => {
  it("registers and retrieves a template by name", () => {
    const registry = createTemplateRegistry<{ name: string; limit: number }>();
    const tpl = { name: "Daily Spend", limit: 100 };
    registry.register(tpl);
    expect(registry.get("Daily Spend")).toBe(tpl);
    expect(registry.has("Daily Spend")).toBe(true);
    expect(registry.size).toBe(1);
  });

  it("rejects a second registration whose name differs only in normalization form", () => {
    const registry = createTemplateRegistry<{ name: string }>();
    registry.register({ name: NFC_CAFE });

    // NFD spelling of the same visible name: same NFC key → conflict, not a
    // look-alike twin with potentially different behavior.
    expect(() => registry.register({ name: NFD_CAFE })).toThrow(
      TemplateNameConflictError,
    );
    expect(registry.size).toBe(1);
    expect(registry.get(NFD_CAFE)?.name).toBe(NFC_CAFE);
  });

  it("conflicts in either registration order", () => {
    const registry = createTemplateRegistry<{ name: string }>();
    registry.register({ name: NFD_CAFE });
    expect(() => registry.register({ name: NFC_CAFE })).toThrow(
      TemplateNameConflictError,
    );
  });

  it("finds a template with a query in the other normalization form", () => {
    const registry = createTemplateRegistry<{ name: string }>();
    registry.register({ name: NFC_CAFE });
    // Lookup normalizes too: an NFD-typed name resolves the NFC entry.
    expect(registry.get(NFD_CAFE)?.name).toBe(NFC_CAFE);
  });

  it("keeps genuinely different names coexisting", () => {
    const registry = createTemplateRegistry<{ name: string }>();
    registry.register({ name: "Daily Spend" });
    registry.register({ name: "daily spend" }); // case is significant
    registry.register({ name: "Weekly Spend" });
    expect(registry.size).toBe(3);
    expect(registry.list().map((t) => t.name)).toEqual([
      "Daily Spend",
      "daily spend",
      "Weekly Spend",
    ]);
  });

  it("reports the normalized name on the conflict error", () => {
    const registry = createTemplateRegistry<{ name: string }>();
    registry.register({ name: NFC_CAFE });
    try {
      registry.register({ name: NFD_CAFE });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(TemplateNameConflictError);
      expect((error as TemplateNameConflictError).normalizedName).toBe(NFC_CAFE);
    }
  });
});
