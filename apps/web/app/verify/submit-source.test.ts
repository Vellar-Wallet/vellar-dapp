import { describe, expect, it } from "vitest";
import {
  assertSafeSourcePaths,
  findUnsafeSourcePaths,
  isSafeSourcePath,
  UnsafeSourcePathError,
} from "./submit-source";

/**
 * #961: a source archive containing a path that escapes the archive root
 * (e.g. `../../`) must be rejected by submission validation before the
 * archive reference is handed to the verification-service build pipeline.
 */

describe("isSafeSourcePath", () => {
  it("accepts ordinary relative source paths", () => {
    expect(isSafeSourcePath("src/lib.rs")).toBe(true);
    expect(isSafeSourcePath("contracts/policy-templates/spending-limit/src/lib.rs")).toBe(true);
    expect(isSafeSourcePath("./Cargo.toml")).toBe(true);
    expect(isSafeSourcePath("README.md")).toBe(true);
    expect(isSafeSourcePath(".github/workflows/ci.yml")).toBe(true);
  });

  it("rejects parent-directory traversal", () => {
    expect(isSafeSourcePath("../../etc/passwd")).toBe(false);
    expect(isSafeSourcePath("src/../../../tmp/evil.rs")).toBe(false);
    expect(isSafeSourcePath("..")).toBe(false);
    expect(isSafeSourcePath("a/../b")).toBe(false); // conservative: any .. segment
    expect(isSafeSourcePath("..\\..\\windows\\system32")).toBe(false); // backslash variant
  });

  it("rejects absolute and drive-rooted paths", () => {
    expect(isSafeSourcePath("/etc/passwd")).toBe(false);
    expect(isSafeSourcePath("\\\\server\\share\\file")).toBe(false);
    expect(isSafeSourcePath("C:\\Windows\\System32")).toBe(false);
    expect(isSafeSourcePath("D:/secrets/key.pem")).toBe(false);
  });

  it("rejects empty and NUL-containing paths", () => {
    expect(isSafeSourcePath("")).toBe(false);
    expect(isSafeSourcePath("src/lib.rs\0.txt")).toBe(false);
  });
});

describe("findUnsafeSourcePaths / assertSafeSourcePaths", () => {
  it("returns only the offending paths", () => {
    const unsafe = findUnsafeSourcePaths([
      "src/lib.rs",
      "../../escape.rs",
      "src/main.rs",
      "/abs/path.rs",
    ]);
    expect(unsafe).toEqual(["../../escape.rs", "/abs/path.rs"]);
  });

  it("passes a clean archive through assertSafeSourcePaths", () => {
    expect(() =>
      assertSafeSourcePaths(["src/lib.rs", "Cargo.toml", "tests/integration.rs"]),
    ).not.toThrow();
  });

  it("throws UnsafeSourcePathError listing the traversal entries", () => {
    expect(() =>
      assertSafeSourcePaths(["src/lib.rs", "../../../root/.ssh/id_rsa", "ok.rs"]),
    ).toThrow(UnsafeSourcePathError);
    try {
      assertSafeSourcePaths(["src/lib.rs", "../../../root/.ssh/id_rsa", "ok.rs"]);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(UnsafeSourcePathError);
      expect((err as UnsafeSourcePathError).paths).toEqual(["../../../root/.ssh/id_rsa"]);
      expect((err as UnsafeSourcePathError).code).toBe("unsafe_source_path");
    }
  });

  it("deduplicates repeated unsafe entries", () => {
    const unsafe = findUnsafeSourcePaths(["../a", "../a", "src/ok.rs"]);
    expect(unsafe).toEqual(["../a"]);
  });
});
