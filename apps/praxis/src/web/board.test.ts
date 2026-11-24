import { describe, expect, it } from "vitest";
import { ALL_SQUARES, getDisplaySquares, isDarkSquare, pickTargetSquare } from "./board";

describe("praxis board helpers", () => {
  it("lists all 64 squares exactly once", () => {
    expect(ALL_SQUARES).toHaveLength(64);
    expect(new Set(ALL_SQUARES).size).toBe(64);
  });

  it("orders display squares for white and black orientation", () => {
    const white = getDisplaySquares("white");
    expect(white).toHaveLength(64);
    expect(white[0]).toBe("a8");
    expect(white[white.length - 1]).toBe("h1");

    const black = getDisplaySquares("black");
    expect(black).toHaveLength(64);
    expect(black[0]).toBe("h1");
    expect(black[black.length - 1]).toBe("a8");
  });

  it("shades a1 dark and h8 dark with alternating parity", () => {
    expect(isDarkSquare("a1")).toBe(true);
    expect(isDarkSquare("h1")).toBe(false);
    expect(isDarkSquare("a8")).toBe(false);
    expect(isDarkSquare("h8")).toBe(true);
  });

  it("picks deterministic targets and never repeats the previous square", () => {
    expect(pickTargetSquare(null, () => 0)).toBe("a1");
    expect(pickTargetSquare("a1", () => 0)).toBe("b1");
    expect(pickTargetSquare(null, () => 63 / 64)).toBe("h8");
    expect(pickTargetSquare("h8", () => 63 / 64)).toBe("a1");
  });
});
