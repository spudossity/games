import { describe, expect, it } from "vitest";
import { countSolutions, solve } from "../src/search";
import { parseGrid } from "../src/types";

const g = (s: string) => parseGrid(s)!;
const SOLVED = "534678912672195348198342567859761423426853791713924856961537284287419635345286179";
const UNIQUE = "530070000600195000098000060800060003400803001700020006060000280000419005000080079";

describe("uniqueness", () => {
  it("counts 0 solutions for contradictory givens (row conflict)", () => {
    expect(countSolutions(g("55" + "0".repeat(79)))).toBe(0);
  });

  it("counts 0 solutions for an unsolvable but conflict-free grid", () => {
    // Row 1 has 1..8 so r1c9 must be 9, but column 9 already holds a 9.
    expect(countSolutions(g("123456780" + "000000009" + "0".repeat(63)))).toBe(0);
  });

  it("counts 1 solution for a unique puzzle", () => {
    expect(countSolutions(g(UNIQUE))).toBe(1);
    expect(countSolutions(g(SOLVED))).toBe(1);
  });

  it("counts 2 (stops at 2) for an empty grid", () => {
    expect(countSolutions(g("0".repeat(81)))).toBe(2);
  });

  it("solve returns the unique solution", () => {
    expect(solve(g(UNIQUE))!.join("")).toBe(SOLVED);
  });

  it("solve returns null for 0 and for 2+ solutions", () => {
    expect(solve(g("55" + "0".repeat(79)))).toBeNull();
    expect(solve(g("0".repeat(81)))).toBeNull();
  });
});
