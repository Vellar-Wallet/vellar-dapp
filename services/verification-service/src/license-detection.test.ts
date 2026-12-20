import { describe, expect, it } from "vitest";
import { detectLicenses, detectSpdxId } from "./license-detection";

describe("detectSpdxId", () => {
  it("finds SPDX-License-Identifier headers", () => {
    expect(detectSpdxId("// SPDX-License-Identifier: Apache-2.0\nfn main() {}")).toBe(
      "Apache-2.0",
    );
    expect(detectSpdxId("# SPDX-License-Identifier: MIT")).toBe("MIT");
  });

  it("finds license field declarations", () => {
    expect(detectSpdxId('license = "BSD-3-Clause"')).toBe("BSD-3-Clause");
    expect(detectSpdxId("license: 'GPL-3.0-only'")).toBe("GPL-3.0-only");
  });

  it("returns undefined when no identifier is present", () => {
    expect(detectSpdxId("fn main() {}")).toBeUndefined();
  });
});

describe("detectLicenses — multiple SPDX ids in one submission (#986)", () => {
  it("reports every distinct license, not whichever file scanned first", () => {
    const result = detectLicenses([
      { path: "src/contract.rs", content: "// SPDX-License-Identifier: Apache-2.0" },
      // A vendored dependency with its own license.
      { path: "vendor/dep.rs", content: "// SPDX-License-Identifier: MIT" },
      { path: "README.md", content: "# docs, no license header" },
    ]);

    expect(result.all).toEqual(["Apache-2.0", "MIT"]);
    // Primary = the contract file's license (first file by default).
    expect(result.primary).toBe("Apache-2.0");
    expect(result.files).toHaveLength(3);
    expect(result.files[2]!.spdx).toBeUndefined();
  });

  it("honors an explicit primaryPath over submission order", () => {
    const result = detectLicenses(
      [
        { path: "vendor/dep.rs", content: "// SPDX-License-Identifier: MIT" },
        { path: "src/contract.rs", content: "// SPDX-License-Identifier: Apache-2.0" },
      ],
      "src/contract.rs",
    );
    expect(result.primary).toBe("Apache-2.0");
    expect(result.all).toEqual(["Apache-2.0", "MIT"]);
  });

  it("reports no licenses when nothing declares one", () => {
    const result = detectLicenses([{ path: "a.rs", content: "fn main() {}" }]);
    expect(result.primary).toBeUndefined();
    expect(result.all).toEqual([]);
  });

  it("dedupes the same license across files", () => {
    const result = detectLicenses([
      { path: "a.rs", content: "// SPDX-License-Identifier: MIT" },
      { path: "b.rs", content: "// SPDX-License-Identifier: MIT" },
    ]);
    expect(result.all).toEqual(["MIT"]);
  });
});
