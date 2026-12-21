import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { diffLines, ReviewDiff } from "./review-diff";

describe("diffLines", () => {
  it("marks added and removed lines", () => {
    const diff = diffLines("a\nb\nc", "a\nx\nc");
    expect(diff).toEqual([
      { type: "same", text: "a" },
      { type: "removed", text: "b" },
      { type: "added", text: "x" },
      { type: "same", text: "c" },
    ]);
  });
});

describe("ReviewDiff first-ever verification (#975)", () => {
  const NEW_SOURCE = "fn main() {\n    verify();\n}\n";

  it("renders the full new source with a first-verification indicator when there is no previous source", () => {
    render(<ReviewDiff previousSource={null} newSource={NEW_SOURCE} />);

    expect(
      screen.getByText(/first verification/i),
    ).toBeTruthy();
    expect(screen.getByText("fn main() {")).toBeTruthy();
    expect(screen.getByText("verify();")).toBeTruthy();
    expect(screen.getByText("}")).toBeTruthy();
  });

  it("treats undefined previousSource the same as null", () => {
    render(<ReviewDiff previousSource={undefined} newSource={NEW_SOURCE} />);
    expect(screen.getByText(/first verification/i)).toBeTruthy();
  });

  it("does not show the first-verification banner when a previous source exists", () => {
    render(
      <ReviewDiff previousSource={"old();"} newSource={"new();"} />,
    );
    expect(screen.queryByText(/first verification/i)).toBeNull();
    expect(screen.getByText("new();")).toBeTruthy();
    expect(screen.getByText("old();")).toBeTruthy();
  });
});
