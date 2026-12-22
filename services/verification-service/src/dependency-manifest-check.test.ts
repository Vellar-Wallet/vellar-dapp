import { describe, expect, it } from "vitest";
import { checkCargoManifest } from "./dependency-manifest-check";

describe("checkCargoManifest", () => {
  it("passes cleanly with no caveats for published crates.io versioned dependencies", () => {
    const cargoToml = `
[package]
name = "vellar-contract"
version = "0.1.0"
edition = "2021"

[dependencies]
soroban-sdk = "21.0.0"
serde = { version = "1.0.210", features = ["derive"] }

[dev-dependencies]
soroban-sdk = { version = "21.0.0", features = ["testutils"] }
`;

    const result = checkCargoManifest(cargoToml);
    expect(result.valid).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.caveats).toEqual([]);
  });

  it("flags a dependency pinned to a git revision (inline table) with a clear caveat", () => {
    const cargoToml = `
[package]
name = "vellar-contract"
version = "0.1.0"

[dependencies]
soroban-sdk = "21.0.0"
custom-oracle = { git = "https://github.com/example/custom-oracle", rev = "a1b2c3d4e5f6" }
`;

    const result = checkCargoManifest(cargoToml);
    expect(result.valid).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.caveats).toHaveLength(1);
    expect(result.caveats[0]).toMatchObject({
      code: "git_rev_pinned",
      dependency: "custom-oracle",
      section: "dependencies",
      gitUrl: "https://github.com/example/custom-oracle",
      rev: "a1b2c3d4e5f6",
    });
    expect(result.caveats[0]?.message).toContain("custom-oracle");
    expect(result.caveats[0]?.message).toContain("a1b2c3d4e5f6");
    expect(result.caveats[0]?.message).toContain("crates.io");
  });

  it("flags a dependency pinned to a git revision declared as a sub-table", () => {
    const cargoToml = `
[package]
name = "vellar-contract"
version = "0.1.0"

[dependencies.custom-lib]
git = "https://github.com/org/custom-lib.git"
rev = "9f8e7d6c5b4a3210"
features = ["alloc"]
`;

    const result = checkCargoManifest(cargoToml);
    expect(result.valid).toBe(true);
    expect(result.caveats).toHaveLength(1);
    expect(result.caveats[0]).toMatchObject({
      code: "git_rev_pinned",
      dependency: "custom-lib",
      section: "dependencies",
      gitUrl: "https://github.com/org/custom-lib.git",
      rev: "9f8e7d6c5b4a3210",
    });
  });

  it("flags an unpinned git dependency (branch/tag/bare git) as git_unpinned", () => {
    const cargoToml = `
[dependencies]
unpinned-branch = { git = "https://github.com/example/repo", branch = "main" }
unpinned-tag = { git = "https://github.com/example/repo2", tag = "v1.0.0" }
`;

    const result = checkCargoManifest(cargoToml);
    expect(result.valid).toBe(true);
    expect(result.caveats).toHaveLength(2);
    expect(result.caveats[0]?.code).toBe("git_unpinned");
    expect(result.caveats[0]?.dependency).toBe("unpinned-branch");
    expect(result.caveats[1]?.code).toBe("git_unpinned");
    expect(result.caveats[1]?.dependency).toBe("unpinned-tag");
  });

  it("flags a local path dependency without a published version", () => {
    const cargoToml = `
[dependencies]
local-helper = { path = "../local-helper" }
published-with-path = { version = "0.2.0", path = "../published-helper" }
`;

    const result = checkCargoManifest(cargoToml);
    expect(result.valid).toBe(true);
    expect(result.caveats).toHaveLength(1);
    expect(result.caveats[0]).toMatchObject({
      code: "path_dependency",
      dependency: "local-helper",
      section: "dependencies",
    });
  });

  it("checks workspace, dev, build, and target-specific dependency sections", () => {
    const cargoToml = `
[workspace.dependencies]
ws-dep = { git = "https://github.com/example/ws", rev = "1111111" }

[build-dependencies]
build-dep = { git = "https://github.com/example/build", rev = "2222222" }

[target.'cfg(target_arch = "wasm32")'.dependencies]
wasm-dep = { git = "https://github.com/example/wasm", rev = "3333333" }
`;

    const result = checkCargoManifest(cargoToml);
    expect(result.valid).toBe(true);
    expect(result.caveats).toHaveLength(3);
    expect(result.caveats.map((c) => c.dependency)).toEqual(["ws-dep", "build-dep", "wasm-dep"]);
    expect(result.caveats.every((c) => c.code === "git_rev_pinned")).toBe(true);
  });

  it("ignores comments and non-dependency sections", () => {
    const cargoToml = `
# Top-level comment
[package]
name = "demo"
# git = "https://example.com/not-a-dep"

[dependencies]
# commented-dep = { git = "https://github.com/example/ignored", rev = "abcdef1" }
soroban-sdk = "21.0.0" # inline comment with # symbol
`;

    const result = checkCargoManifest(cargoToml);
    expect(result.valid).toBe(true);
    expect(result.caveats).toEqual([]);
  });

  it("rejects an empty or whitespace-only manifest", () => {
    const empty = checkCargoManifest("   \n\t  ");
    expect(empty.valid).toBe(false);
    expect(empty.error).toContain("empty");
    expect(empty.caveats).toEqual([]);
  });

  it("rejects malformed section headers and malformed inline tables", () => {
    const badHeader = checkCargoManifest('[dependencies\nsoroban-sdk = "21.0.0"');
    expect(badHeader.valid).toBe(false);
    expect(badHeader.error).toContain("Malformed TOML section header");

    const badInline = checkCargoManifest(
      `[dependencies]\ncustom = { git = "https://github.com/example/repo", rev = "abc123"`,
    );
    expect(badInline.valid).toBe(false);
    expect(badInline.error).toContain("Malformed inline table");
  });
});
