// Logical solver shared by grade() and hints. Implements the full ladder:
// Beginner/Easy: naked single, hidden single.
// Medium: naked pair, hidden pair, pointing, claiming.
// Hard: naked triple, hidden triple, X-Wing.
// Expert: Swordfish, XY-Wing.
// Puzzles that need anything beyond these grade as "unsolved".
// Tiny and Small (singles-only levels) are graded from SINGLES_ONLY_LEVELS.
import { countSolutions } from "./search";
import type {
  Cells,
  CellIndex,
  Digit,
  Elimination,
  EliminationTechnique,
  Grid,
  Level,
  Notes,
  Puzzle,
  Shape,
  Step,
  Technique,
} from "./types";
import { DEFAULT_SHAPE, SHAPES, gridFromGivens } from "./types";
import { unitsFor, type Units } from "./units";

export type Hint =
  | { readonly kind: "step"; readonly step: Step; readonly explanation: string }
  | { readonly kind: "wrong-entry"; readonly cells: readonly [CellIndex, ...CellIndex[]] }
  | { readonly kind: "solved" }
  | { readonly kind: "stuck" };

export interface LogicState {
  readonly grid: Grid;
  readonly candidates: Cells<Notes>;
  /** Omitted means 9×9. */
  readonly shape?: Shape;
}

/** Techniques in the order the solver tries them. */
export const TECHNIQUE_ORDER: readonly Technique[] = [
  "naked-single",
  "hidden-single",
  "naked-pair",
  "hidden-pair",
  "pointing",
  "claiming",
  "naked-triple",
  "hidden-triple",
  "x-wing",
  "swordfish",
  "xy-wing",
];

/** Levels graded by singles alone: the puzzle must have one solution, a given count in the band, and only single steps. */
export const SINGLES_ONLY_LEVELS: readonly { readonly level: Level; readonly minGivens: number; readonly maxGivens: number }[] = [
  { level: "tiny", minGivens: 8, maxGivens: 10 },
  { level: "small", minGivens: 18, maxGivens: 22 },
];

const ci = (n: number) => n as CellIndex;
const bitOf = (d: number) => 1 << (d - 1);
const popcount = (n: number) => {
  let c = 0;
  for (; n; n &= n - 1) c++;
  return c;
};
const digitsOf = (mask: number, size: number): Digit[] => {
  const out: Digit[] = [];
  for (let d = 1; d <= size; d++) if (mask & bitOf(d)) out.push(d as Digit);
  return out;
};

/** Candidate masks from the grid alone: empty cells get every digit not seen by a peer. */
export function computeCandidates(grid: Grid, shape: Shape = DEFAULT_SHAPE): Cells<Notes> {
  const { peers } = unitsFor(shape);
  const full = (1 << shape.size) - 1;
  const out: number[] = [];
  for (let i = 0; i < shape.size * shape.size; i++) {
    if (grid[i] !== null) {
      out.push(0);
      continue;
    }
    let mask = full;
    for (const p of peers[i]!) {
      const d = grid[p];
      if (d !== null && d !== undefined) mask &= ~bitOf(d);
    }
    out.push(mask);
  }
  return out as unknown as Cells<Notes>;
}

export function initialState(grid: Grid, shape: Shape = DEFAULT_SHAPE): LogicState {
  return { grid, candidates: computeCandidates(grid, shape), shape };
}

/** Applies a step and returns the new state. */
export function applyStep(state: LogicState, step: Step): LogicState {
  const { peers } = unitsFor(state.shape);
  const grid = state.grid.slice() as (Digit | null)[];
  const cand = state.candidates.slice() as number[];
  if (step.kind === "place") {
    const { cell, digit } = step.placements[0];
    grid[cell] = digit;
    cand[cell] = 0;
    for (const p of peers[cell]!) cand[p]! &= ~bitOf(digit);
  } else {
    for (const e of step.eliminations) for (const d of e.digits) cand[e.cell]! &= ~bitOf(d);
  }
  return { ...state, grid: grid as unknown as Grid, candidates: cand as unknown as Cells<Notes> };
}

type Ctx = { cand: readonly number[]; grid: Grid; u: Units; size: number };

const isOpen = (c: Ctx, i: number) => c.grid[i] === null;

function nakedSingle(c: Ctx): Step | null {
  for (let i = 0; i < c.size * c.size; i++) {
    if (!isOpen(c, i) || popcount(c.cand[i]!) !== 1) continue;
    const digit = digitsOf(c.cand[i]!, c.size)[0]!;
    return { kind: "place", technique: "naked-single", placements: [{ cell: ci(i), digit }], cells: [ci(i)] };
  }
  return null;
}

function hiddenSingle(c: Ctx): Step | null {
  for (const unit of c.u.all) {
    for (let d = 1; d <= c.size; d++) {
      const where = unit.filter((i) => isOpen(c, i) && c.cand[i]! & bitOf(d));
      if (where.length === 1) {
        const cell = ci(where[0]!);
        return {
          kind: "place",
          technique: "hidden-single",
          placements: [{ cell, digit: d as Digit }],
          cells: [cell],
        };
      }
    }
  }
  return null;
}

function eliminateStep(
  c: Ctx,
  technique: EliminationTechnique,
  pattern: readonly number[],
  removals: Map<number, number>,
): Step | null {
  const eliminations: Elimination[] = [];
  for (const [cell, mask] of [...removals].sort((a, b) => a[0] - b[0])) {
    if (mask === 0) continue;
    eliminations.push({ cell: ci(cell), digits: digitsOf(mask, c.size) as [Digit, ...Digit[]] });
  }
  if (eliminations.length === 0) return null;
  return {
    kind: "eliminate",
    technique,
    eliminations: eliminations as [Elimination, ...Elimination[]],
    cells: pattern.map(ci),
  };
}

function nakedPair(c: Ctx): Step | null {
  for (const unit of c.u.all) {
    const open = unit.filter((i) => isOpen(c, i));
    for (let a = 0; a < open.length; a++) {
      const ca = open[a]!;
      if (popcount(c.cand[ca]!) !== 2) continue;
      for (let b = a + 1; b < open.length; b++) {
        const cb = open[b]!;
        if (c.cand[cb] !== c.cand[ca]) continue;
        const mask = c.cand[ca]!;
        const removals = new Map<number, number>();
        for (const o of open) {
          if (o === ca || o === cb) continue;
          const hit = c.cand[o]! & mask;
          if (hit) removals.set(o, hit);
        }
        const step = eliminateStep(c, "naked-pair", [ca, cb], removals);
        if (step) return step;
      }
    }
  }
  return null;
}

function hiddenPair(c: Ctx): Step | null {
  for (const unit of c.u.all) {
    const where: number[][] = [];
    for (let d = 1; d <= c.size; d++) where.push(unit.filter((i) => isOpen(c, i) && c.cand[i]! & bitOf(d)));
    for (let d1 = 1; d1 <= c.size; d1++) {
      const w1 = where[d1 - 1]!;
      if (w1.length !== 2) continue;
      for (let d2 = d1 + 1; d2 <= c.size; d2++) {
        const w2 = where[d2 - 1]!;
        if (w2.length !== 2 || w2[0] !== w1[0] || w2[1] !== w1[1]) continue;
        const keep = bitOf(d1) | bitOf(d2);
        const removals = new Map<number, number>();
        for (const cell of w1) {
          const extra = c.cand[cell]! & ~keep;
          if (extra) removals.set(cell, extra);
        }
        const step = eliminateStep(c, "hidden-pair", w1, removals);
        if (step) return step;
      }
    }
  }
  return null;
}

/** Box/line interaction. pointing: digit confined to a line within a box. claiming: confined to a box within a line. */
function intersections(c: Ctx, technique: "pointing" | "claiming"): Step | null {
  const { rows, cols, boxes, rowOf, colOf, boxOf } = c.u;
  const sources = technique === "pointing" ? boxes : [...rows, ...cols];
  for (const unit of sources) {
    for (let d = 1; d <= c.size; d++) {
      const where = unit.filter((i) => isOpen(c, i) && c.cand[i]! & bitOf(d));
      if (where.length < 2) continue;
      const targets: (readonly number[])[] = [];
      if (technique === "pointing") {
        if (where.every((i) => rowOf(i) === rowOf(where[0]!))) targets.push(rows[rowOf(where[0]!)]!);
        if (where.every((i) => colOf(i) === colOf(where[0]!))) targets.push(cols[colOf(where[0]!)]!);
      } else if (where.every((i) => boxOf(i) === boxOf(where[0]!))) {
        targets.push(boxes[boxOf(where[0]!)]!);
      }
      for (const target of targets) {
        const removals = new Map<number, number>();
        for (const o of target) {
          if (where.includes(o) || !isOpen(c, o)) continue;
          if (c.cand[o]! & bitOf(d)) removals.set(o, bitOf(d));
        }
        const step = eliminateStep(c, technique, where, removals);
        if (step) return step;
      }
    }
  }
  return null;
}

function nakedTriple(c: Ctx): Step | null {
  for (const unit of c.u.all) {
    const open = unit.filter((i) => isOpen(c, i) && popcount(c.cand[i]!) <= 3);
    for (let a = 0; a < open.length; a++) {
      for (let b = a + 1; b < open.length; b++) {
        for (let d = b + 1; d < open.length; d++) {
          const trio = [open[a]!, open[b]!, open[d]!];
          const mask = trio.reduce((m, i) => m | c.cand[i]!, 0);
          if (popcount(mask) !== 3) continue;
          const removals = new Map<number, number>();
          for (const o of unit) {
            if (!isOpen(c, o) || trio.includes(o)) continue;
            const hit = c.cand[o]! & mask;
            if (hit) removals.set(o, hit);
          }
          const step = eliminateStep(c, "naked-triple", trio, removals);
          if (step) return step;
        }
      }
    }
  }
  return null;
}

function hiddenTriple(c: Ctx): Step | null {
  for (const unit of c.u.all) {
    const where: number[][] = [];
    for (let d = 1; d <= c.size; d++) where.push(unit.filter((i) => isOpen(c, i) && c.cand[i]! & bitOf(d)));
    for (let d1 = 1; d1 <= c.size; d1++) {
      if (where[d1 - 1]!.length < 2) continue;
      for (let d2 = d1 + 1; d2 <= c.size; d2++) {
        if (where[d2 - 1]!.length < 2) continue;
        for (let d3 = d2 + 1; d3 <= c.size; d3++) {
          if (where[d3 - 1]!.length < 2) continue;
          const cells = [...new Set([...where[d1 - 1]!, ...where[d2 - 1]!, ...where[d3 - 1]!])].sort((x, y) => x - y);
          if (cells.length !== 3) continue;
          const keep = bitOf(d1) | bitOf(d2) | bitOf(d3);
          const removals = new Map<number, number>();
          for (const cell of cells) {
            const extra = c.cand[cell]! & ~keep;
            if (extra) removals.set(cell, extra);
          }
          const step = eliminateStep(c, "hidden-triple", cells, removals);
          if (step) return step;
        }
      }
    }
  }
  return null;
}

/** Fish of the given size (2 = X-Wing, 3 = Swordfish), over rows then columns. */
function fish(c: Ctx, size: 2 | 3, technique: "x-wing" | "swordfish"): Step | null {
  for (const byRow of [true, false]) {
    const bases = byRow ? c.u.rows : c.u.cols;
    const covers = byRow ? c.u.cols : c.u.rows;
    const crossOf = byRow ? c.u.colOf : c.u.rowOf;
    const baseOf = byRow ? c.u.rowOf : c.u.colOf;
    for (let d = 1; d <= c.size; d++) {
      const lines: { base: number; cross: number[]; cells: number[] }[] = [];
      for (let b = 0; b < c.size; b++) {
        const cells = bases[b]!.filter((i) => isOpen(c, i) && c.cand[i]! & bitOf(d));
        if (cells.length >= 2 && cells.length <= size) lines.push({ base: b, cross: cells.map(crossOf), cells });
      }
      const pick = (start: number, chosen: typeof lines): Step | null => {
        if (chosen.length === size) {
          const cross = [...new Set(chosen.flatMap((l) => l.cross))].sort((x, y) => x - y);
          if (cross.length !== size) return null;
          const baseSet = new Set(chosen.map((l) => l.base));
          const removals = new Map<number, number>();
          for (const x of cross) {
            for (const o of covers[x]!) {
              if (baseSet.has(baseOf(o)) || !isOpen(c, o)) continue;
              if (c.cand[o]! & bitOf(d)) removals.set(o, bitOf(d));
            }
          }
          return eliminateStep(c, technique, chosen.flatMap((l) => l.cells), removals);
        }
        for (let i = start; i < lines.length; i++) {
          const step = pick(i + 1, [...chosen, lines[i]!]);
          if (step) return step;
        }
        return null;
      };
      const step = pick(0, []);
      if (step) return step;
    }
  }
  return null;
}

/** Pivot {x,y} with wings {x,z} and {y,z} that both see the pivot: z leaves cells seeing both wings. */
function xyWing(c: Ctx): Step | null {
  const { peers } = c.u;
  for (let p = 0; p < c.size * c.size; p++) {
    if (!isOpen(c, p) || popcount(c.cand[p]!) !== 2) continue;
    const wings = peers[p]!.filter((i) => isOpen(c, i) && popcount(c.cand[i]!) === 2);
    for (let a = 0; a < wings.length; a++) {
      for (let b = a + 1; b < wings.length; b++) {
        const w1 = wings[a]!;
        const w2 = wings[b]!;
        const m1 = c.cand[w1]!;
        const m2 = c.cand[w2]!;
        if ((m1 ^ m2) !== c.cand[p] || popcount(m1 & m2) !== 1) continue;
        const z = m1 & m2;
        const removals = new Map<number, number>();
        for (const o of peers[w1]!) {
          if (o === p || o === w2 || !isOpen(c, o) || !peers[w2]!.includes(o)) continue;
          if (c.cand[o]! & z) removals.set(o, z);
        }
        const step = eliminateStep(c, "xy-wing", [p, w1, w2], removals);
        if (step) return step;
      }
    }
  }
  return null;
}

const FINDERS: readonly ((c: Ctx) => Step | null)[] = [
  nakedSingle,
  hiddenSingle,
  nakedPair,
  hiddenPair,
  (c) => intersections(c, "pointing"),
  (c) => intersections(c, "claiming"),
  nakedTriple,
  hiddenTriple,
  (c) => fish(c, 2, "x-wing"),
  (c) => fish(c, 3, "swordfish"),
  xyWing,
];

/** The first applicable step in ladder order, or null. Always restarts from the easiest technique. */
export function nextStep(state: LogicState): Step | null {
  const shape = state.shape ?? DEFAULT_SHAPE;
  const ctx: Ctx = { cand: state.candidates, grid: state.grid, u: unitsFor(shape), size: shape.size };
  for (const find of FINDERS) {
    const step = find(ctx);
    if (step) return step;
  }
  return null;
}

/** Short human-readable explanation of a step. */
export function explain(step: Step, shape: Shape = DEFAULT_SHAPE): string {
  const pos = (i: number) => `r${Math.floor(i / shape.size) + 1}c${(i % shape.size) + 1}`;
  const cells = step.cells.map(pos).join(", ");
  switch (step.technique) {
    case "naked-single": {
      const p = step.placements[0];
      return `Naked single: ${pos(p.cell)} can only be ${p.digit}.`;
    }
    case "hidden-single": {
      const p = step.placements[0];
      return `Hidden single: ${p.digit} fits in only one cell of a row, column or box, at ${pos(p.cell)}.`;
    }
    case "naked-pair":
      return `Naked pair at ${cells}: these two cells share the same two candidates, so no other cell in their unit can use them.`;
    case "hidden-pair":
      return `Hidden pair at ${cells}: two digits fit only in these two cells, so all other candidates can be removed from them.`;
    case "pointing":
      return `Pointing: within a box, a digit is confined to ${cells}, which share a line, so it is removed from the rest of that line.`;
    case "claiming":
      return `Claiming: within a line, a digit is confined to ${cells}, which share a box, so it is removed from the rest of that box.`;
    case "naked-triple":
      return `Naked triple at ${cells}: these three cells together hold only three candidates, so no other cell in their unit can use them.`;
    case "hidden-triple":
      return `Hidden triple at ${cells}: three digits fit only in these three cells, so all other candidates can be removed from them.`;
    case "x-wing":
      return `X-Wing at ${cells}: a digit is confined to the same two columns (or rows) in two rows (or columns), so it is removed from the rest of those columns (or rows).`;
    case "swordfish":
      return `Swordfish at ${cells}: a digit is confined to the same three columns (or rows) across three rows (or columns), so it is removed from the rest of those columns (or rows).`;
    case "xy-wing": {
      const z = step.eliminations[0].digits[0];
      return `XY-Wing at ${cells}: the pivot and its two wings force ${z} into one of the wings, so ${z} is removed from cells that see both wings.`;
    }
  }
}

export type Grade =
  | { readonly kind: "graded"; readonly level: Level; readonly techniques: readonly Technique[] }
  | { readonly kind: "unsolved" };

/** Runs nextStep to exhaustion. Returns the trace and whether the grid was filled. */
export function trace(grid: Grid, shape: Shape = DEFAULT_SHAPE): { steps: Step[]; solved: boolean } {
  let state = initialState(grid, shape);
  const steps: Step[] = [];
  for (;;) {
    if (state.grid.every((d) => d !== null)) return { steps, solved: true };
    const step = nextStep(state);
    if (!step) return { steps, solved: false };
    steps.push(step);
    state = applyStep(state, step);
  }
}

export function grade(puzzle: Pick<Puzzle, "givens">, shape: Shape = DEFAULT_SHAPE): Grade {
  const grid = gridFromGivens(puzzle.givens);
  if (grid.length !== shape.size * shape.size) return { kind: "unsolved" };
  if (countSolutions(grid, shape) !== 1) return { kind: "unsolved" };
  const { steps, solved } = trace(grid, shape);
  if (!solved) return { kind: "unsolved" };
  const used = TECHNIQUE_ORDER.filter((t) => steps.some((s) => s.technique === t));
  const givens = grid.filter((d) => d !== null).length;

  if (shape.size !== 9) {
    const singlesOnly = used.every((t) => t === "naked-single" || t === "hidden-single");
    const entry = SINGLES_ONLY_LEVELS.find(
      (e) => SHAPES[e.level].size === shape.size && givens >= e.minGivens && givens <= e.maxGivens,
    );
    if (!singlesOnly || !entry) return { kind: "unsolved" };
    return { kind: "graded", level: entry.level, techniques: used };
  }

  const hardest = used.reduce((m, t) => Math.max(m, TECHNIQUE_ORDER.indexOf(t)), -1);
  let level: Level;
  if (hardest >= TECHNIQUE_ORDER.indexOf("swordfish")) {
    level = "expert";
  } else if (hardest >= TECHNIQUE_ORDER.indexOf("naked-triple")) {
    level = "hard";
  } else if (hardest >= TECHNIQUE_ORDER.indexOf("naked-pair")) {
    level = "medium";
  } else {
    level = givens >= 40 ? "beginner" : "easy";
  }
  return { kind: "graded", level, techniques: used };
}
