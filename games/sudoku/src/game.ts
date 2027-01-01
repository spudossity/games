// Game reducer, conflicts and hints. Pure: no DOM, no storage.
import { applyStep, explain, initialState, nextStep, type Hint, type LogicState } from "./logic";
import { solve } from "./search";
import type {
  CellChange,
  CellIndex,
  Cells,
  Digit,
  GameState,
  Grid,
  Move,
  Notes,
  PlayerCell,
  Puzzle,
  PuzzleId,
  SolvedGrid,
  Step,
} from "./types";
import { DEFAULT_SHAPE, SHAPES, gridFromGivens, type Shape } from "./types";
import { unitsFor } from "./units";

export const UNDO_CAP = 100;

const EMPTY: PlayerCell = { value: null, notes: 0 as Notes };
const bit = (d: Digit): number => 1 << (d - 1);
const cellsOf = (cells: PlayerCell[]): Cells<PlayerCell> => cells as unknown as Cells<PlayerCell>;
const asCell = (i: number): CellIndex => i as CellIndex;

const peerCache = new Map<Shape, readonly (readonly number[])[]>();

/** The cells sharing a row, column or box with each cell, ascending (20 per cell on 9×9). */
export function peersFor(shape: Shape = DEFAULT_SHAPE): readonly (readonly number[])[] {
  let out = peerCache.get(shape);
  if (!out) {
    out = unitsFor(shape).peers.map((p) => [...p].sort((a, b) => a - b));
    peerCache.set(shape, out);
  }
  return out;
}

/** The 9×9 peers, kept for existing callers. */
export const PEERS: readonly (readonly number[])[] = peersFor(DEFAULT_SHAPE);

/** A puzzle opened for play: its givens and its solution, computed once at open. */
export interface Session {
  readonly puzzle: Puzzle;
  readonly givens: Grid;
  readonly solution: SolvedGrid;
}

/** The shape of the puzzle a session plays. */
export const sessionShape = (session: Session): Shape => SHAPES[session.puzzle.level];

/** The single start function used by the UI (and by the every-puzzle test). Computes the solution once. */
export function openPuzzle(puzzle: Puzzle): Session {
  const givens = gridFromGivens(puzzle.givens);
  const solution = solve(givens, SHAPES[puzzle.level]);
  if (solution === null) throw new Error(`puzzle ${puzzle.id} has no unique solution`);
  return { puzzle, givens, solution };
}

export function newGame(puzzleId: PuzzleId, shape: Shape = DEFAULT_SHAPE): GameState {
  return {
    puzzleId,
    cells: cellsOf(Array.from({ length: shape.size * shape.size }, () => EMPTY)),
    past: [],
    future: [],
  };
}

export type Action =
  | { readonly type: "digit"; readonly cell: CellIndex; readonly digit: Digit }
  | { readonly type: "note"; readonly cell: CellIndex; readonly digit: Digit }
  | { readonly type: "erase"; readonly cell: CellIndex }
  | { readonly type: "hint" } // applies the current next hint step
  | { readonly type: "undo" }
  | { readonly type: "redo" }
  | { readonly type: "restart" };

/** The grid the player sees: givens plus entries. */
export function boardGrid(givens: Grid, state: GameState): Grid {
  return givens.map((g, i) => g ?? state.cells[i]!.value) as unknown as Grid;
}

function samePlayerCell(a: PlayerCell, b: PlayerCell): boolean {
  return a.value === b.value && a.notes === b.notes;
}

function push(state: GameState, changes: CellChange[]): GameState {
  const real = changes.filter((c) => !samePlayerCell(c.before, c.after));
  if (real.length === 0) return state;
  const cells = state.cells.slice() as PlayerCell[];
  for (const c of real) cells[c.cell] = c.after;
  const past = [...state.past, real as unknown as Move].slice(-UNDO_CAP);
  return { ...state, cells: cellsOf(cells), past, future: [] };
}

function digitChanges(shape: Shape, givens: Grid, state: GameState, cell: CellIndex, digit: Digit): CellChange[] {
  const before = state.cells[cell]!;
  const changes: CellChange[] = [{ cell, before, after: { value: digit, notes: 0 } }];
  for (const p of peersFor(shape)[cell]!) {
    const pc = state.cells[p]!;
    if (givens[p] === null && pc.value === null && (pc.notes & bit(digit)) !== 0) {
      changes.push({ cell: asCell(p), before: pc, after: { value: null, notes: (pc.notes & ~bit(digit)) as Notes } });
    }
  }
  return changes;
}

function applyMove(state: GameState, move: Move, dir: "before" | "after"): PlayerCell[] {
  const cells = state.cells.slice() as PlayerCell[];
  for (const c of move) cells[c.cell] = c[dir];
  return cells;
}

/** Candidate state after replaying eliminations up to and including `step` (the hint's logical context). */
function hintMove(shape: Shape, givens: Grid, state: GameState, step: Step, before: LogicState): CellChange[] {
  if (step.kind === "place") {
    const { cell, digit } = step.placements[0];
    return givens[cell] === null ? digitChanges(shape, givens, state, cell, digit) : [];
  }
  const after = applyStep(before, step).candidates;
  const elim = new Map(step.eliminations.map((e) => [e.cell as number, e.digits.reduce((m, d) => m | bit(d), 0)]));
  const changes: CellChange[] = [];
  for (let i = 0; i < shape.size * shape.size; i++) {
    const cur = state.cells[i]!;
    if (givens[i] !== null || cur.value !== null) continue;
    let notes = cur.notes as number;
    if (notes === 0) notes = after[i]!;
    else notes &= ~(elim.get(i) ?? 0);
    if (notes !== cur.notes) changes.push({ cell: asCell(i), before: cur, after: { value: null, notes: notes as Notes } });
  }
  return changes;
}

function isReflected(step: Step, state: GameState): boolean {
  if (step.kind !== "eliminate") return false;
  return step.eliminations.every((e) => {
    const c = state.cells[e.cell]!;
    return c.value === null && c.notes !== 0 && e.digits.every((d) => (c.notes & bit(d)) === 0);
  });
}

/** Cells whose entries differ from the solution. */
export function wrongEntries(session: Session, state: GameState): CellIndex[] {
  const out: CellIndex[] = [];
  for (let i = 0; i < session.solution.length; i++) {
    const v = state.cells[i]!.value;
    if (session.givens[i] === null && v !== null && v !== session.solution[i]) out.push(asCell(i));
  }
  return out;
}

export function isSolved(session: Session, state: GameState): boolean {
  for (let i = 0; i < session.solution.length; i++) {
    const v = session.givens[i] ?? state.cells[i]!.value;
    if (v !== session.solution[i]) return false;
  }
  return true;
}

/** The next step not yet reflected on the board, found by the same nextStep() that grades puzzles. */
function findStep(session: Session, state: GameState): { step: Step; before: LogicState } | null {
  let ls = initialState(boardGrid(session.givens, state), sessionShape(session));
  for (;;) {
    const step = nextStep(ls);
    if (step === null) return null;
    if (!isReflected(step, state)) return { step, before: ls };
    ls = applyStep(ls, step);
  }
}

export function computeHint(session: Session, state: GameState): Hint {
  const wrong = wrongEntries(session, state);
  if (wrong.length > 0) return { kind: "wrong-entry", cells: wrong as [CellIndex, ...CellIndex[]] };
  if (isSolved(session, state)) return { kind: "solved" };
  const found = findStep(session, state);
  return found === null ? { kind: "stuck" } : { kind: "step", step: found.step, explanation: explain(found.step, sessionShape(session)) };
}

export function reduce(session: Session, state: GameState, action: Action): GameState {
  const { givens } = session;
  const shape = sessionShape(session);
  switch (action.type) {
    case "digit": {
      if (givens[action.cell] !== null || state.cells[action.cell]!.value === action.digit) return state;
      if (action.digit > shape.size) return state;
      return push(state, digitChanges(shape, givens, state, action.cell, action.digit));
    }
    case "note": {
      const before = state.cells[action.cell]!;
      if (givens[action.cell] !== null || before.value !== null || action.digit > shape.size) return state;
      const notes = (before.notes ^ bit(action.digit)) as Notes;
      return push(state, [{ cell: action.cell, before, after: { value: null, notes } }]);
    }
    case "erase": {
      if (givens[action.cell] !== null) return state;
      return push(state, [{ cell: action.cell, before: state.cells[action.cell]!, after: EMPTY }]);
    }
    case "hint": {
      const found = findStep(session, state);
      if (found === null || wrongEntries(session, state).length > 0) return state;
      // The board is unchanged since the hint was shown (any change clears the hint), so this is the shown step.
      return push(state, hintMove(shape, givens, state, found.step, found.before));
    }
    case "undo": {
      const move = state.past[state.past.length - 1];
      if (!move) return state;
      return {
        ...state,
        cells: cellsOf(applyMove(state, move, "before")),
        past: state.past.slice(0, -1),
        future: [...state.future, move],
      };
    }
    case "redo": {
      const move = state.future[state.future.length - 1];
      if (!move) return state;
      return {
        ...state,
        cells: cellsOf(applyMove(state, move, "after")),
        past: [...state.past, move].slice(-UNDO_CAP),
        future: state.future.slice(0, -1),
      };
    }
    case "restart": {
      const changes: CellChange[] = [];
      state.cells.forEach((c, i) => {
        if (!samePlayerCell(c, EMPTY)) changes.push({ cell: asCell(i), before: c, after: EMPTY });
      });
      return push(state, changes);
    }
  }
}

/** Cells whose value repeats in a row, column or box (givens included). */
export function conflictCells(grid: Grid, shape: Shape = DEFAULT_SHAPE): ReadonlySet<number> {
  const out = new Set<number>();
  const peers = peersFor(shape);
  for (let i = 0; i < shape.size * shape.size; i++) {
    const v = grid[i];
    if (v === null || v === undefined) continue;
    for (const p of peers[i]!) {
      if (grid[p] === v) {
        out.add(i);
        break;
      }
    }
  }
  return out;
}

export { bit as noteBit };
