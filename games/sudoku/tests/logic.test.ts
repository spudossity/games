import { describe, expect, it } from "vitest";
import {
  applyStep,
  computeCandidates,
  explain,
  grade,
  initialState,
  nextStep,
  TECHNIQUE_ORDER,
  trace,
  type LogicState,
} from "../src/logic";
import { countSolutions, solve } from "../src/search";
import {
  SHAPES,
  parseGivenString,
  parseGrid,
  type Cells,
  type Digit,
  type Grid,
  type Notes,
  type Shape,
  type Technique,
} from "../src/types";
import { unitsFor } from "../src/units";

const givens = (s: string) => parseGivenString(s)!;
const bit = (d: number) => 1 << (d - 1);
const ALL = 511;

/** Empty board where every cell has every candidate, with per-cell overrides. */
function state(over: Record<number, number[]>, placed: Record<number, Digit> = {}): LogicState {
  const grid = new Array(81).fill(null) as (Digit | null)[];
  const cand = new Array(81).fill(ALL) as number[];
  for (const [i, d] of Object.entries(placed)) {
    grid[Number(i)] = d;
    cand[Number(i)] = 0;
  }
  for (const [i, ds] of Object.entries(over)) cand[Number(i)] = ds.reduce((m, d) => m | bit(d), 0);
  return { grid: grid as unknown as Grid, candidates: cand as unknown as Cells<Notes> };
}
const without = (...ds: number[]) => [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => !ds.includes(d));
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

const P = {
  beginner: "000930006000000000700000900000040000000603849004209165803592671597461083120380594",
  beginnerNaked: "002000000180402003450090102090007840807100005210009376004208097521004038008365210",
  easy: "530070000600195000098000060800060003400803001700020006060000280000419005000080079",
  mediumPair: "005008021040000008090650000000070510007836000000000000000000040180029003900300000",
  mediumPointing: "001000079200540010000000000000020006800014025090060000000008060700230890183000002",
  mediumHiddenPair: "000105080000040000076009500410000000090600000050030002000800000200060047030020900",
  needsMore: "000200005900000604080007002000086010200300000000400008003020500002003061070045900",
  hardNakedTriple: "501000098090000010000000200010380000060402800000000700050004960000030040207960005",
  hardHiddenTriple: "574930000000000009000200400000000008840007012000300000037000024080050600002090000",
  hardXWing: "102040000340008000000065000090000000000007035003250060006000290010003007900000100",
  expertSwordfish: "040000030500106000600005082400002000085000090000700000059000000000407003100080060",
  expertXyWing: "000210003400003700015700020000000106050000900002805000040102000000004000700000000",
};

/** Asserts a step is an elimination with exactly these (sorted) cells and removals. */
function expectElimination(
  step: ReturnType<typeof nextStep>,
  technique: Technique,
  cells: number[],
  removed: Record<number, number[]>,
) {
  expect(step).toMatchObject({ kind: "eliminate", technique });
  if (step?.kind !== "eliminate") throw new Error("expected elimination");
  expect([...step.cells].sort((a, b) => a - b)).toEqual(cells);
  expect(Object.fromEntries(step.eliminations.map((e) => [e.cell, e.digits]))).toEqual(removed);
}

describe("techniques (nextStep)", () => {
  it("naked single", () => {
    const step = nextStep(state({ 40: [6] }));
    expect(step).toMatchObject({ kind: "place", technique: "naked-single", placements: [{ cell: 40, digit: 6 }] });
  });

  it("hidden single", () => {
    const over: Record<number, number[]> = {};
    for (const c of range(0, 8)) if (c !== 4) over[c] = without(7);
    const step = nextStep(state(over));
    expect(step).toMatchObject({ kind: "place", technique: "hidden-single", placements: [{ cell: 4, digit: 7 }] });
  });

  it("naked pair removes the pair from the rest of the unit", () => {
    const step = nextStep(state({ 0: [1, 2], 1: [1, 2] }));
    expect(step).toMatchObject({ kind: "eliminate", technique: "naked-pair", cells: [0, 1] });
    if (step?.kind !== "eliminate") throw new Error();
    expect(step.eliminations.map((e) => e.cell)).toEqual(range(2, 8));
    for (const e of step.eliminations) expect(e.digits).toEqual([1, 2]);
  });

  it("hidden pair removes other candidates from the pair cells", () => {
    const over: Record<number, number[]> = {};
    for (const c of range(2, 8)) over[c] = without(1, 2);
    const step = nextStep(state(over));
    expect(step).toMatchObject({ kind: "eliminate", technique: "hidden-pair", cells: [0, 1] });
    if (step?.kind !== "eliminate") throw new Error();
    expect(step.eliminations).toEqual([
      { cell: 0, digits: range(3, 9) },
      { cell: 1, digits: range(3, 9) },
    ]);
  });

  it("pointing removes the digit from the rest of the line", () => {
    const over: Record<number, number[]> = {};
    for (const c of [9, 10, 11, 18, 19, 20]) over[c] = without(5);
    const step = nextStep(state(over));
    expect(step).toMatchObject({ kind: "eliminate", technique: "pointing", cells: [0, 1, 2] });
    if (step?.kind !== "eliminate") throw new Error();
    expect(step.eliminations.map((e) => e.cell)).toEqual(range(3, 8));
    for (const e of step.eliminations) expect(e.digits).toEqual([5]);
  });

  it("claiming removes the digit from the rest of the box", () => {
    const over: Record<number, number[]> = {};
    for (const c of range(3, 8)) over[c] = without(5);
    const step = nextStep(state(over));
    expect(step).toMatchObject({ kind: "eliminate", technique: "claiming", cells: [0, 1, 2] });
    if (step?.kind !== "eliminate") throw new Error();
    expect(step.eliminations.map((e) => e.cell)).toEqual([9, 10, 11, 18, 19, 20]);
  });

  it("naked triple removes the triple's digits from the rest of the unit", () => {
    const step = nextStep(state({ 0: [1, 2], 1: [2, 3], 2: [1, 3] }));
    expectElimination(step, "naked-triple", [0, 1, 2], Object.fromEntries(range(3, 8).map((c) => [c, [1, 2, 3]])));
  });

  it("hidden triple removes other candidates from the triple cells", () => {
    const over: Record<number, number[]> = {};
    for (const c of [3, 4, 5, 6, 7, 8, 9, 10, 11, 18, 19, 20]) over[c] = without(1, 2, 3);
    const step = nextStep(state(over));
    const others = [4, 5, 6, 7, 8, 9];
    expectElimination(step, "hidden-triple", [0, 1, 2], { 0: others, 1: others, 2: others });
  });

  it("X-Wing removes the digit from the rest of the two columns", () => {
    const over: Record<number, number[]> = {};
    for (const c of range(0, 8)) if (c !== 1 && c !== 6) over[c] = without(5);
    for (const c of range(36, 44)) if (c !== 37 && c !== 42) over[c] = without(5);
    const step = nextStep(state(over));
    const removed: Record<number, number[]> = {};
    for (const r of [1, 2, 3, 5, 6, 7, 8]) for (const col of [1, 6]) removed[r * 9 + col] = [5];
    expectElimination(step, "x-wing", [1, 6, 37, 42], removed);
  });

  it("Swordfish removes the digit from the rest of the three columns", () => {
    const keep = new Set([1, 4, 31, 34, 55, 61]);
    const over: Record<number, number[]> = {};
    for (const r of [0, 3, 6]) for (const c of range(r * 9, r * 9 + 8)) if (!keep.has(c)) over[c] = without(5);
    const step = nextStep(state(over));
    const removed: Record<number, number[]> = {};
    for (const r of [1, 2, 4, 5, 7, 8]) for (const col of [1, 4, 7]) removed[r * 9 + col] = [5];
    expectElimination(step, "swordfish", [1, 4, 31, 34, 55, 61], removed);
  });

  it("XY-Wing removes z from cells that see both wings", () => {
    const step = nextStep(state({ 0: [1, 2], 1: [1, 3], 27: [2, 3] }));
    expectElimination(step, "xy-wing", [0, 1, 27], { 9: [3], 18: [3], 28: [3], 37: [3], 46: [3] });
  });

  it("tries techniques in ladder order (naked single before hidden single)", () => {
    const over: Record<number, number[]> = { 10: [3] };
    for (const c of range(0, 8)) over[c] = without(7);
    expect(nextStep(state(over))).toMatchObject({ technique: "naked-single" });
  });

  it("returns null when nothing applies", () => {
    expect(nextStep(state({}))).toBeNull();
  });

  it("never proposes an elimination that removes nothing", () => {
    // Pair already exclusive: others have no 1 or 2.
    const over: Record<number, number[]> = { 0: [1, 2], 1: [1, 2] };
    for (const c of range(2, 8)) over[c] = without(1, 2);
    const s = state(over);
    const step = nextStep(s);
    if (step?.kind !== "eliminate") throw new Error("expected elimination");
    for (const e of step.eliminations) for (const d of e.digits) expect(s.candidates[e.cell]! & bit(d)).not.toBe(0);
  });

  it("applyStep places a digit and clears it from peers", () => {
    const s = initialState(parseGrid("0".repeat(81))!);
    const step = nextStep({ ...s, candidates: state({ 0: [4] }).candidates })!;
    const next = applyStep(s, step);
    expect(next.grid[0]).toBe(4);
    expect(next.candidates[0]).toBe(0);
    expect(next.candidates[1]! & bit(4)).toBe(0);
    expect(next.candidates[80]! & bit(4)).not.toBe(0);
  });

  it("computeCandidates excludes peer digits", () => {
    const c = computeCandidates(parseGrid("5" + "0".repeat(80))!);
    expect(c[0]).toBe(0);
    expect(c[1]! & bit(5)).toBe(0);
    expect(c[9]! & bit(5)).toBe(0);
    expect(c[10]! & bit(5)).toBe(0);
    expect(c[40]).toBe(ALL);
  });

  it("explain produces text for every technique", () => {
    const fishOver: Record<number, number[]> = {};
    for (const c of range(0, 8)) if (c !== 1 && c !== 6) fishOver[c] = without(5);
    for (const c of range(36, 44)) if (c !== 37 && c !== 42) fishOver[c] = without(5);
    for (const s of [
      state({ 40: [6] }),
      state({ 0: [1, 2], 1: [1, 2] }),
      state({ 0: [1, 2], 1: [2, 3], 2: [1, 3] }),
      state(fishOver),
      state({ 0: [1, 2], 1: [1, 3], 27: [2, 3] }),
    ]) {
      expect(explain(nextStep(s)!).length).toBeGreaterThan(10);
    }
  });
});

describe("grade", () => {
  it("beginner: singles only with at least 40 givens", () => {
    const r = grade({ givens: givens(P.beginner) });
    expect(r).toMatchObject({ kind: "graded", level: "beginner" });
    expect(P.beginner.replace(/0/g, "").length).toBeGreaterThanOrEqual(40);
    expect(grade({ givens: givens(P.beginnerNaked) })).toMatchObject({ level: "beginner", techniques: ["naked-single"] });
  });

  it("easy: singles only with fewer than 40 givens", () => {
    const r = grade({ givens: givens(P.easy) });
    expect(r).toMatchObject({ kind: "graded", level: "easy" });
    expect(P.easy.replace(/0/g, "").length).toBeLessThan(40);
  });

  it("medium: naked pair", () => {
    const r = grade({ givens: givens(P.mediumPair) });
    expect(r).toMatchObject({ kind: "graded", level: "medium" });
    expect((r as unknown as { techniques: Technique[] }).techniques).toContain("naked-pair");
  });

  it("medium: pointing", () => {
    const r = grade({ givens: givens(P.mediumPointing) });
    expect(r).toMatchObject({ kind: "graded", level: "medium" });
    expect((r as unknown as { techniques: Technique[] }).techniques).toContain("pointing");
  });

  it("medium: hidden pair", () => {
    const r = grade({ givens: givens(P.mediumHiddenPair) });
    expect(r).toMatchObject({ kind: "graded", level: "medium" });
    expect((r as unknown as { techniques: Technique[] }).techniques).toContain("hidden-pair");
  });

  it.each([
    ["hardNakedTriple", "naked-triple", "hard"],
    ["hardHiddenTriple", "hidden-triple", "hard"],
    ["hardXWing", "x-wing", "hard"],
    ["expertSwordfish", "swordfish", "expert"],
    ["expertXyWing", "xy-wing", "expert"],
  ] as const)("%s: hardest technique is %s, so the level is %s", (key, technique, level) => {
    const r = grade({ givens: givens(P[key]) });
    if (r.kind !== "graded") throw new Error("expected graded");
    expect(r.level).toBe(level);
    expect(r.techniques).toContain(technique);
    expect(r.techniques[r.techniques.length - 1]).toBe(technique);
  });

  it("grading ladder: each level is the hardest technique used, in ladder order", () => {
    const levelOf = (k: keyof typeof P) => (grade({ givens: givens(P[k]) }) as { level: string }).level;
    expect(
      (["beginner", "easy", "mediumPair", "hardXWing", "expertSwordfish"] as const).map(levelOf),
    ).toEqual(["beginner", "easy", "medium", "hard", "expert"]);
    expect(TECHNIQUE_ORDER.slice(-5)).toEqual(["naked-triple", "hidden-triple", "x-wing", "swordfish", "xy-wing"]);
  });

  it("unsolved: unique puzzle needing techniques beyond Expert", () => {
    expect(grade({ givens: givens(P.needsMore) })).toEqual({ kind: "unsolved" });
  });

  it("unsolved: multiple solutions and zero solutions", () => {
    expect(grade({ givens: givens("0".repeat(81)) })).toEqual({ kind: "unsolved" });
    expect(grade({ givens: givens("55" + "0".repeat(79)) })).toEqual({ kind: "unsolved" });
  });
});

describe("grade and nextStep share one trace", () => {
  it.each(Object.entries(P).filter(([k]) => k !== "needsMore"))("%s: replaying nextStep reproduces grade()", (_, p) => {
    const graded = grade({ givens: givens(p) });
    if (graded.kind !== "graded") throw new Error("expected graded");
    let s = initialState(parseGrid(p)!);
    const used = new Set<Technique>();
    for (let guard = 0; guard < 2000; guard++) {
      const step = nextStep(s);
      if (!step) break;
      used.add(step.technique);
      s = applyStep(s, step);
    }
    expect(s.grid.every((d) => d !== null)).toBe(true);
    expect(s.grid.join("")).toBe(solve(parseGrid(p)!)!.join(""));
    expect([...used].sort()).toEqual([...graded.techniques].sort());
  });
});

// ---- Small-grid addendum, row r1 ----

const TINY = SHAPES.tiny;
const SMALL = SHAPES.small;
const TINY_SOLUTION = "1234341221434321";
const TINY_PUZZLE = "1200001220030320"; // 8 givens, every step a single
const SMALL_SOLUTION = "123456456123231564564231312645645312";
const grid = (s: string, shape: Shape) => parseGrid(s, shape)!;

/** Carves a 6×6 puzzle from SMALL_SOLUTION in a fixed order, keeping one solution and singles-only solvability. */
function carveSmall(target: number): string {
  const cells = SMALL_SOLUTION.split("");
  const order = Array.from({ length: 36 }, (_, i) => (i * 7 + 3) % 36);
  let givenCount = 36;
  for (const i of order) {
    if (givenCount <= target) break;
    const keep = cells[i]!;
    cells[i] = "0";
    const g = grid(cells.join(""), SMALL);
    if (countSolutions(g, SMALL) === 1 && trace(g, SMALL).solved) givenCount--;
    else cells[i] = keep;
  }
  return cells.join("");
}

describe("small grids", () => {
  it("AC49 solver and grader handle 4x4 and 6x6", () => {
    // 4×4: unique solution, graded tiny, singles only.
    const tiny = grid(TINY_PUZZLE, TINY);
    expect(countSolutions(tiny, TINY)).toBe(1);
    expect(solve(tiny, TINY)!.join("")).toBe(TINY_SOLUTION);
    const gt = grade({ givens: parseGivenString(TINY_PUZZLE, TINY)! }, TINY);
    expect(gt).toMatchObject({ kind: "graded", level: "tiny" });
    for (const t of (gt as unknown as { techniques: Technique[] }).techniques) {
      expect(["naked-single", "hidden-single"]).toContain(t);
    }
    // 4×4: conflicting givens (two 1s in a row) have no solution; an empty grid has many.
    const conflict = "1100000000000000";
    expect(countSolutions(grid(conflict, TINY), TINY)).toBe(0);
    expect(solve(grid(conflict, TINY), TINY)).toBeNull();
    expect(grade({ givens: parseGivenString(conflict, TINY)! }, TINY)).toEqual({ kind: "unsolved" });
    const empty4 = "0".repeat(16);
    expect(countSolutions(grid(empty4, TINY), TINY)).toBe(2);
    expect(solve(grid(empty4, TINY), TINY)).toBeNull();
    expect(grade({ givens: parseGivenString(empty4, TINY)! }, TINY)).toEqual({ kind: "unsolved" });
    // Unique and singles-solvable, but 16 givens is outside the 8–10 band.
    expect(countSolutions(grid(TINY_SOLUTION, TINY), TINY)).toBe(1);
    expect(grade({ givens: parseGivenString(TINY_SOLUTION, TINY)! }, TINY)).toEqual({ kind: "unsolved" });
    // Digits above the size are not accepted as givens.
    expect(parseGivenString("5" + "0".repeat(15), TINY)).toBeNull();

    // 6×6 with 2×3 boxes.
    const solved = grid(SMALL_SOLUTION, SMALL);
    expect(countSolutions(solved, SMALL)).toBe(1);
    expect(solve(solved, SMALL)!.join("")).toBe(SMALL_SOLUTION);
    const puzzle = carveSmall(20);
    const n = puzzle.replace(/0/g, "").length;
    expect(n).toBeGreaterThanOrEqual(18);
    expect(n).toBeLessThanOrEqual(22);
    expect(solve(grid(puzzle, SMALL), SMALL)!.join("")).toBe(SMALL_SOLUTION);
    expect(grade({ givens: parseGivenString(puzzle, SMALL)! }, SMALL)).toMatchObject({ kind: "graded", level: "small" });
    // Outside the band (full grid), conflicting, and multiple-solution 6×6 grids.
    expect(grade({ givens: parseGivenString(SMALL_SOLUTION, SMALL)! }, SMALL)).toEqual({ kind: "unsolved" });
    const conflict6 = "12" + "0".repeat(11) + "2" + "0".repeat(22); // two 2s in column 1 (cells 1 and 13)
    expect(countSolutions(grid(conflict6, SMALL), SMALL)).toBe(0);
    expect(grade({ givens: parseGivenString(conflict6, SMALL)! }, SMALL)).toEqual({ kind: "unsolved" });
    expect(countSolutions(grid("0".repeat(36), SMALL), SMALL)).toBe(2);
    expect(grade({ givens: parseGivenString("0".repeat(36), SMALL)! }, SMALL)).toEqual({ kind: "unsolved" });
    // Box shape matters: in a 2×3 box, cells 0 and 13 (row 2, col 1) are not peers; 0 and 8 (row 1, col 2) are.
    const peers = unitsFor(SMALL).peers;
    expect(peers[0]).toContain(8);
    expect(peers[0]).not.toContain(13);
    expect(peers[0]!.length).toBe(5 + 5 + 2); // row, column, and the 2 box cells outside both
    expect(unitsFor(TINY).peers[0]!.length).toBe(3 + 3 + 1);
  });

  it("AC55 existing 9x9 behavior is unchanged", () => {
    // An omitted Shape is the 9×9 shape, and passing it explicitly gives identical results.
    for (const key of ["beginner", "beginnerNaked", "easy", "mediumPair", "mediumPointing", "mediumHiddenPair"] as const) {
      const p = P[key];
      expect(grade({ givens: givens(p) }, SHAPES.beginner)).toEqual(grade({ givens: givens(p) }));
      expect(solve(parseGrid(p)!, SHAPES.beginner)!.join("")).toBe(solve(parseGrid(p)!)!.join(""));
      expect(countSolutions(parseGrid(p)!, SHAPES.beginner)).toBe(1);
      expect(computeCandidates(parseGrid(p)!, SHAPES.beginner)).toEqual(computeCandidates(parseGrid(p)!));
    }
    expect(grade({ givens: givens(P.beginner) })).toMatchObject({ kind: "graded", level: "beginner" });
    expect(grade({ givens: givens(P.easy) })).toMatchObject({ kind: "graded", level: "easy" });
    expect(grade({ givens: givens(P.mediumPair) })).toMatchObject({ kind: "graded", level: "medium" });
    // 9×9 geometry: 20 peers per cell, 27 units, 3×3 boxes.
    const u = unitsFor();
    expect(u.peers.every((p) => p.length === 20)).toBe(true);
    expect(u.all.length).toBe(27);
    expect(u.boxOf(40)).toBe(4);
    expect(SHAPES.expert).toEqual({ size: 9, boxRows: 3, boxCols: 3 });
    // 9×9 givens still accept only 0..9 over 81 characters.
    expect(parseGivenString("0".repeat(81))).not.toBeNull();
    expect(parseGivenString("0".repeat(80))).toBeNull();
    expect(parseGivenString("0".repeat(80) + "a")).toBeNull();
  });
});
