import { describe, expect, it } from "vitest";
import {
  givensFromGrid,
  gridFromGivens,
  parseCellIndex,
  parseCells,
  parseDigit,
  parseGivenString,
  parseGrid,
  parseLevel,
  parseNotes,
  parsePuzzleIdFormat,
} from "../src/types";

describe("parsers", () => {
  it("parseCellIndex accepts integers 0..80 only", () => {
    expect(parseCellIndex(0)).toBe(0);
    expect(parseCellIndex(80)).toBe(80);
    for (const bad of [-1, 81, 1.5, NaN, "3", null, undefined]) expect(parseCellIndex(bad)).toBeNull();
  });

  it("parseDigit accepts 1..9 only", () => {
    expect(parseDigit(9)).toBe(9);
    for (const bad of [0, 10, 2.5, "1"]) expect(parseDigit(bad)).toBeNull();
  });

  it("parseNotes accepts 0..511 only", () => {
    expect(parseNotes(0)).toBe(0);
    expect(parseNotes(511)).toBe(511);
    expect(parseNotes(512)).toBeNull();
    expect(parseNotes(-1)).toBeNull();
  });

  it("parseCells requires length 81", () => {
    expect(parseCells(new Array(81).fill(null))).not.toBeNull();
    expect(parseCells(new Array(80).fill(null))).toBeNull();
    expect(parseCells("x".repeat(81))).toBeNull();
  });

  it("parseGivenString requires 81 digits", () => {
    expect(parseGivenString("0".repeat(81))).not.toBeNull();
    expect(parseGivenString("0".repeat(80))).toBeNull();
    expect(parseGivenString("0".repeat(80) + "a")).toBeNull();
    expect(parseGivenString(5)).toBeNull();
  });

  it("parsePuzzleIdFormat and parseLevel validate", () => {
    expect(parsePuzzleIdFormat("M-0421")).toBe("M-0421");
    expect(parsePuzzleIdFormat("")).toBeNull();
    expect(parsePuzzleIdFormat("a b")).toBeNull();
    expect(parsePuzzleIdFormat("m-0421")).toBeNull();
    expect(parsePuzzleIdFormat("E-421")).toBeNull();
    expect(parsePuzzleIdFormat("Z-0421")).toBeNull();
    expect(parseLevel("medium")).toBe("medium");
    expect(parseLevel("insane")).toBeNull();
  });

  it("parseGrid and givensFromGrid round-trip, mapping 0 to null", () => {
    const s = "53" + "0".repeat(79);
    const grid = parseGrid(s)!;
    expect(grid[0]).toBe(5);
    expect(grid[1]).toBe(3);
    expect(grid[2]).toBeNull();
    expect(givensFromGrid(grid)).toBe(s);
    expect(parseGrid("nope")).toBeNull();
    expect(gridFromGivens(parseGivenString(s)!)).toEqual(grid);
  });
});
