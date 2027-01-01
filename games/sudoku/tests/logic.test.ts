import { describe, expect, it } from "vitest";
import { applyStep, computeCandidates, explain, grade, initialState, nextStep, type LogicState } from "../src/logic";
import { solve } from "../src/search";
import { parseGivenString, parseGrid, type Cells, type Digit, type Grid, type Notes, type Technique } from "../src/types";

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
};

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

  it("explain produces text for every implemented technique", () => {
    for (const s of [state({ 40: [6] }), state({ 0: [1, 2], 1: [1, 2] })]) {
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

  it("unsolved: unique puzzle needing techniques beyond Medium", () => {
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
