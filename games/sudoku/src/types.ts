// Sudoku domain types and boundary parsers.

type Brand<T, B extends string> = T & { readonly __brand: B };

export type Digit = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type CellIndex = Brand<number, "CellIndex">; // integer 0..80, created only by parseCellIndex()
export type Cells<T> = readonly T[] & { readonly __cells: "81" }; // length 81, created only by parseCells()
export type Grid = Cells<Digit | null>; // index = row * 9 + column
export type SolvedGrid = Cells<Digit>;
export type GivenString = Brand<string, "GivenString">; // /^[0-9]{81}$/
export type PuzzleId = Brand<string, "PuzzleId">;
export type Level = "beginner" | "easy" | "medium" | "hard" | "expert";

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

export type Notes = Brand<number, "Notes">; // 9-bit mask, 0..511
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

export function parseCellIndex(n: unknown): CellIndex | null {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 80 ? (n as CellIndex) : null;
}

export function parseDigit(n: unknown): Digit | null {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 9 ? (n as Digit) : null;
}

export function parseNotes(n: unknown): Notes | null {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 511 ? (n as Notes) : null;
}

export function parseCells<T>(items: unknown): Cells<T> | null {
  return Array.isArray(items) && items.length === 81 ? (items.slice() as unknown as Cells<T>) : null;
}

export function parseGivenString(s: unknown): GivenString | null {
  return typeof s === "string" && /^[0-9]{81}$/.test(s) ? (s as GivenString) : null;
}

/** Format only: one level letter, a hyphen, four digits. Bank membership is checked by bank.ts parsePuzzleId(). */
export function parsePuzzleIdFormat(s: unknown): PuzzleId | null {
  return typeof s === "string" && /^[BEMHX]-\d{4}$/.test(s) ? (s as PuzzleId) : null;
}

export function parseLevel(s: unknown): Level | null {
  return s === "beginner" || s === "easy" || s === "medium" || s === "hard" || s === "expert" ? s : null;
}

/** "0" is an empty cell. Returns a Grid (row-major). */
export function gridFromGivens(givens: GivenString): Grid {
  const out: (Digit | null)[] = [];
  for (const ch of givens) out.push(ch === "0" ? null : (Number(ch) as Digit));
  return out as unknown as Grid;
}

export function parseGrid(s: unknown): Grid | null {
  const g = parseGivenString(s);
  return g === null ? null : gridFromGivens(g);
}

export function givensFromGrid(grid: Grid): GivenString {
  return grid.map((d) => (d === null ? "0" : String(d))).join("") as GivenString;
}
