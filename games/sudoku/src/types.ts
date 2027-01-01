// Sudoku domain types and boundary parsers.

type Brand<T, B extends string> = T & { readonly __brand: B };

export type Digit = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type CellIndex = Brand<number, "CellIndex">; // integer 0..size²-1, created only by parseCellIndex()
export type Cells<T> = readonly T[] & { readonly __cells: "cells" }; // length size², created only by parseCells()
export type Grid = Cells<Digit | null>; // index = row * size + column
export type SolvedGrid = Cells<Digit>;
export type GivenString = Brand<string, "GivenString">; // size² characters, 0 or 1..size
export type PuzzleId = Brand<string, "PuzzleId">;
export type Level = "tiny" | "small" | "beginner" | "easy" | "medium" | "hard" | "expert";

/** Board geometry. Size-dependent functions take a Shape; an omitted Shape means 9×9. */
export type Shape = { size: 4 | 6 | 9; boxRows: number; boxCols: number };
export const SHAPES: Readonly<Record<Level, Shape>> = {
  tiny: { size: 4, boxRows: 2, boxCols: 2 },
  small: { size: 6, boxRows: 2, boxCols: 3 },
  beginner: { size: 9, boxRows: 3, boxCols: 3 },
  easy: { size: 9, boxRows: 3, boxCols: 3 },
  medium: { size: 9, boxRows: 3, boxCols: 3 },
  hard: { size: 9, boxRows: 3, boxCols: 3 },
  expert: { size: 9, boxRows: 3, boxCols: 3 },
};
export const DEFAULT_SHAPE: Shape = SHAPES.beginner;

export type SingleTechnique = "naked-single" | "hidden-single";
export type EliminationTechnique =
  | "naked-pair"
  | "hidden-pair"
  | "pointing"
  | "claiming"
  | "naked-triple"
  | "hidden-triple"
  | "x-wing"
  | "swordfish"
  | "xy-wing";
export type Technique = SingleTechnique | EliminationTechnique;

export interface Puzzle {
  readonly id: PuzzleId;
  readonly level: Level;
  readonly givens: GivenString;
  readonly techniques: readonly Technique[];
}

export interface Placement {
  readonly cell: CellIndex;
  readonly digit: Digit;
}
export interface Elimination {
  readonly cell: CellIndex;
  readonly digits: readonly [Digit, ...Digit[]];
}

export type Step =
  | {
      readonly kind: "place";
      readonly technique: SingleTechnique;
      readonly placements: readonly [Placement];
      readonly cells: readonly CellIndex[];
    }
  | {
      readonly kind: "eliminate";
      readonly technique: EliminationTechnique;
      readonly eliminations: readonly [Elimination, ...Elimination[]];
      readonly cells: readonly CellIndex[];
    };

export type Notes = Brand<number, "Notes">; // size-bit mask, 0..2^size-1
export type PlayerCell =
  | { readonly value: Digit; readonly notes: 0 } // a filled cell has no notes
  | { readonly value: null; readonly notes: Notes };

export interface CellChange {
  readonly cell: CellIndex; // never a given cell
  readonly before: PlayerCell;
  readonly after: PlayerCell;
}
export type Move = readonly [CellChange, ...CellChange[]];

export interface GameState {
  readonly puzzleId: PuzzleId;
  readonly cells: Cells<PlayerCell>; // givens are protected by the reducer
  readonly past: readonly Move[]; // undo, capped at 100 moves
  readonly future: readonly Move[]; // redo; cleared by a new move
}

// ---- Boundary parsers: return null on invalid input, never throw. ----

export function parseCellIndex(n: unknown, shape: Shape = DEFAULT_SHAPE): CellIndex | null {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n < shape.size * shape.size ? (n as CellIndex) : null;
}

export function parseDigit(n: unknown, shape: Shape = DEFAULT_SHAPE): Digit | null {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= shape.size ? (n as Digit) : null;
}

export function parseNotes(n: unknown, shape: Shape = DEFAULT_SHAPE): Notes | null {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n < 1 << shape.size ? (n as Notes) : null;
}

export function parseCells<T>(items: unknown, shape: Shape = DEFAULT_SHAPE): Cells<T> | null {
  return Array.isArray(items) && items.length === shape.size * shape.size
    ? (items.slice() as unknown as Cells<T>)
    : null;
}

export function parseGivenString(s: unknown, shape: Shape = DEFAULT_SHAPE): GivenString | null {
  if (typeof s !== "string" || s.length !== shape.size * shape.size) return null;
  for (const ch of s) if (ch < "0" || ch > String(shape.size)) return null;
  return s as GivenString;
}

/** Format only: one level letter, a hyphen, four digits. Bank membership is checked by bank.ts parsePuzzleId(). */
export function parsePuzzleIdFormat(s: unknown): PuzzleId | null {
  return typeof s === "string" && /^[TSBEMHX]-\d{4}$/.test(s) ? (s as PuzzleId) : null;
}

export function parseLevel(s: unknown): Level | null {
  return s === "tiny" ||
    s === "small" ||
    s === "beginner" ||
    s === "easy" ||
    s === "medium" ||
    s === "hard" ||
    s === "expert"
    ? s
    : null;
}

/** "0" is an empty cell. Returns a Grid (row-major). */
export function gridFromGivens(givens: GivenString): Grid {
  const out: (Digit | null)[] = [];
  for (const ch of givens) out.push(ch === "0" ? null : (Number(ch) as Digit));
  return out as unknown as Grid;
}

export function parseGrid(s: unknown, shape: Shape = DEFAULT_SHAPE): Grid | null {
  const g = parseGivenString(s, shape);
  return g === null ? null : gridFromGivens(g);
}

export function givensFromGrid(grid: Grid): GivenString {
  return grid.map((d) => (d === null ? "0" : String(d))).join("") as GivenString;
}
