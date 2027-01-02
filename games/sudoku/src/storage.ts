// localStorage persistence. Every key is `<gameId>:<name>`; Sudoku can only name `sudoku:` keys.
import { LEVEL_LETTER } from "./bank";
import type { CellChange, GameState, Level, Move, Notes, PlayerCell, PuzzleId, Shape } from "./types";
import { SHAPES, parseCellIndex, parseDigit, parseNotes, parsePuzzleIdFormat } from "./types";

export type StorageKey<G extends string, N extends string> = `${G}:${N}`;
type SudokuKey = StorageKey<"sudoku", string>;

export const GAME_ID = "sudoku";
export const PROGRESS_KEY: SudokuKey = "sudoku:progress";
export const SETTINGS_KEY: SudokuKey = "sudoku:settings";
export const puzzleKey = (id: PuzzleId): SudokuKey => `sudoku:puzzle:${id}`;

export interface SudokuPuzzleRecordV1 {
  readonly schemaVersion: 1;
  readonly state: GameState;
  readonly completed: boolean;
  readonly updatedAt: string; // ISO 8601
  /** Play time so far. Optional so a record without it still loads (it resumes at 0). */
  readonly elapsedMs?: number;
}
export type SudokuPuzzleRecord = SudokuPuzzleRecordV1;

export interface SudokuSettingsV1 {
  readonly schemaVersion: 1;
  readonly highlightConflicts: boolean;
  readonly lastPuzzleId: PuzzleId | null;
}

export interface SolvedEntry {
  readonly firstSolvedAt: string; // ISO 8601
  readonly bestTimeMs: number;
  readonly solveCount: number;
}
export interface SudokuProgressV1 {
  readonly schemaVersion: 1;
  readonly solved: Readonly<Record<string, SolvedEntry>>;
}

export type Loaded<T> =
  | { readonly kind: "empty" }
  | { readonly kind: "ok"; readonly value: T; readonly migrated: boolean }
  | { readonly kind: "read-only"; readonly reason: "newer" | "unknown" | "corrupt"; readonly raw: string };

export type SaveResult = "saved" | "failed" | "blocked";

const CURRENT_VERSION = 1;

/** Migration `n` turns a version-n record into version n + 1. Version 1 has an empty chain. */
const MIGRATIONS: Readonly<Record<number, (raw: Record<string, unknown>) => Record<string, unknown>>> = {};

// ---- helpers ----

function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const blockedByStorage = new WeakMap<Storage, Set<string>>();
function blocked(storage: Storage): Set<string> {
  let s = blockedByStorage.get(storage);
  if (!s) blockedByStorage.set(storage, (s = new Set()));
  return s;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function stringify(raw: unknown): string {
  try {
    return JSON.stringify(raw) ?? "";
  } catch {
    return "";
  }
}

/** Runs the migration chain. Returns the current-version object, or a read-only verdict. */
function upgrade(raw: unknown): { ok: Record<string, unknown>; migrated: boolean } | Loaded<never> {
  if (!isObj(raw)) return { kind: "read-only", reason: "corrupt", raw: stringify(raw) };
  const v = raw["schemaVersion"];
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) return { kind: "read-only", reason: "unknown", raw: stringify(raw) };
  if (v > CURRENT_VERSION) return { kind: "read-only", reason: "newer", raw: stringify(raw) };
  let cur = raw;
  let n = v;
  try {
    while (n < CURRENT_VERSION) {
      const step = MIGRATIONS[n];
      if (!step) return { kind: "read-only", reason: "unknown", raw: stringify(raw) };
      cur = step(cur);
      n++;
    }
  } catch {
    return { kind: "read-only", reason: "corrupt", raw: stringify(raw) };
  }
  return { ok: cur, migrated: n !== v };
}

const corrupt = (raw: unknown): Loaded<never> => ({ kind: "read-only", reason: "corrupt", raw: stringify(raw) });

// ---- shape validation (boundary parsers; never throw) ----

/** The shape of a saved puzzle, from its id's level letter. */
function shapeOfId(id: PuzzleId): Shape | null {
  const level = (Object.keys(LEVEL_LETTER) as Level[]).find((l) => LEVEL_LETTER[l] === id[0]);
  return level === undefined ? null : SHAPES[level];
}

function parsePlayerCell(v: unknown, shape: Shape): PlayerCell | null {
  if (!isObj(v)) return null;
  const notes = parseNotes(v["notes"], shape);
  if (notes === null) return null;
  if (v["value"] === null) return { value: null, notes };
  const d = parseDigit(v["value"], shape);
  return d !== null && notes === 0 ? { value: d, notes: 0 } : null;
}

function parseMoves(v: unknown, shape: Shape): Move[] | null {
  if (!Array.isArray(v) || v.length > 100) return null;
  const out: Move[] = [];
  for (const m of v) {
    if (!Array.isArray(m) || m.length === 0) return null;
    const changes: CellChange[] = [];
    for (const c of m) {
      if (!isObj(c)) return null;
      const cell = c["cell"];
      const before = parsePlayerCell(c["before"], shape);
      const after = parsePlayerCell(c["after"], shape);
      const idx = parseCellIndex(cell, shape);
      if (idx === null || !before || !after) return null;
      changes.push({ cell: idx, before, after });
    }
    out.push(changes as unknown as Move);
  }
  return out;
}

function parseState(v: unknown): GameState | null {
  if (!isObj(v)) return null;
  const puzzleId = parsePuzzleIdFormat(v["puzzleId"]);
  const rawCells = v["cells"];
  const shape = puzzleId === null ? null : shapeOfId(puzzleId);
  if (puzzleId === null || shape === null || !Array.isArray(rawCells) || rawCells.length !== shape.size * shape.size) return null;
  const cells: PlayerCell[] = [];
  for (const c of rawCells) {
    const pc = parsePlayerCell(c, shape);
    if (pc === null) return null;
    cells.push(pc);
  }
  const past = parseMoves(v["past"], shape);
  const future = parseMoves(v["future"], shape);
  if (past === null || future === null) return null;
  return { puzzleId, cells: cells as unknown as GameState["cells"], past, future };
}

/** Migrates and validates a stored puzzle record. Never throws. */
export function migrateSudokuPuzzle(raw: unknown): Loaded<SudokuPuzzleRecord> {
  const up = upgrade(raw);
  if ("kind" in up) return up;
  const r = up.ok;
  const state = parseState(r["state"]);
  const elapsed = r["elapsedMs"];
  if (
    state === null ||
    typeof r["completed"] !== "boolean" ||
    typeof r["updatedAt"] !== "string" ||
    (elapsed !== undefined && (typeof elapsed !== "number" || !Number.isFinite(elapsed) || elapsed < 0))
  ) {
    return corrupt(raw);
  }
  const value: SudokuPuzzleRecord = {
    schemaVersion: 1,
    state,
    completed: r["completed"],
    updatedAt: r["updatedAt"],
    ...(typeof elapsed === "number" ? { elapsedMs: elapsed } : {}),
  };
  return { kind: "ok", value, migrated: up.migrated };
}

export function migrateSudokuSettings(raw: unknown): Loaded<SudokuSettingsV1> {
  const up = upgrade(raw);
  if ("kind" in up) return up;
  const r = up.ok;
  const last = r["lastPuzzleId"];
  const id = last === null ? null : parsePuzzleIdFormat(last);
  if (typeof r["highlightConflicts"] !== "boolean" || (last !== null && id === null)) return corrupt(raw);
  return {
    kind: "ok",
    value: { schemaVersion: 1, highlightConflicts: r["highlightConflicts"], lastPuzzleId: id },
    migrated: up.migrated,
  };
}

export function migrateSudokuProgress(raw: unknown): Loaded<SudokuProgressV1> {
  const up = upgrade(raw);
  if ("kind" in up) return up;
  const solvedRaw = up.ok["solved"];
  if (!isObj(solvedRaw)) return corrupt(raw);
  const solved: Record<string, SolvedEntry> = {};
  for (const [id, e] of Object.entries(solvedRaw)) {
    if (
      parsePuzzleIdFormat(id) === null ||
      !isObj(e) ||
      typeof e["firstSolvedAt"] !== "string" ||
      typeof e["bestTimeMs"] !== "number" ||
      !Number.isFinite(e["bestTimeMs"]) ||
      e["bestTimeMs"] < 0 ||
      typeof e["solveCount"] !== "number" ||
      !Number.isInteger(e["solveCount"]) ||
      e["solveCount"] < 1
    ) {
      return corrupt(raw);
    }
    solved[id] = { firstSolvedAt: e["firstSolvedAt"], bestTimeMs: e["bestTimeMs"], solveCount: e["solveCount"] };
  }
  return { kind: "ok", value: { schemaVersion: 1, solved }, migrated: up.migrated };
}

// ---- reading and writing ----

function write(storage: Storage | null, key: SudokuKey, value: unknown): SaveResult {
  if (storage === null) return "failed";
  if (blocked(storage).has(key)) return "blocked";
  try {
    storage.setItem(key, JSON.stringify(value));
    return "saved";
  } catch {
    return "failed"; // quota or access error: keep playing in memory
  }
}

function read<T>(
  storage: Storage | null,
  key: SudokuKey,
  migrate: (raw: unknown) => Loaded<T>,
): Loaded<T> {
  if (storage === null) return { kind: "empty" };
  let text: string | null;
  try {
    text = storage.getItem(key);
  } catch {
    return { kind: "empty" };
  }
  if (text === null) return { kind: "empty" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    blocked(storage).add(key);
    return { kind: "read-only", reason: "corrupt", raw: text };
  }
  const res = migrate(parsed);
  if (res.kind === "read-only") {
    blocked(storage).add(key); // never overwritten until the player explicitly resets it
    return { kind: "read-only", reason: res.reason, raw: text };
  }
  if (res.kind === "ok" && res.migrated) write(storage, key, res.value); // a successful migration is written back once
  return res;
}

export function loadSudokuPuzzle(id: PuzzleId, storage: Storage | null = defaultStorage()): Loaded<SudokuPuzzleRecord> {
  return read(storage, puzzleKey(id), migrateSudokuPuzzle);
}

export function saveSudokuPuzzle(record: SudokuPuzzleRecord, storage: Storage | null = defaultStorage()): SaveResult {
  return write(storage, puzzleKey(record.state.puzzleId), record);
}

/** Explicit player reset of one puzzle: replaces only that key and lifts the save block. */
export function resetSudokuPuzzle(id: PuzzleId, storage: Storage | null = defaultStorage()): void {
  if (storage === null) return;
  const key = puzzleKey(id);
  try {
    storage.removeItem(key);
  } catch {
    /* ignore */
  }
  blocked(storage).delete(key);
}

export function loadSettings(storage: Storage | null = defaultStorage()): Loaded<SudokuSettingsV1> {
  return read(storage, SETTINGS_KEY, migrateSudokuSettings);
}

export function saveSettings(s: SudokuSettingsV1, storage: Storage | null = defaultStorage()): SaveResult {
  return write(storage, SETTINGS_KEY, s);
}

export function loadProgress(storage: Storage | null = defaultStorage()): Loaded<SudokuProgressV1> {
  return read(storage, PROGRESS_KEY, migrateSudokuProgress);
}

export function saveProgress(p: SudokuProgressV1, storage: Storage | null = defaultStorage()): SaveResult {
  return write(storage, PROGRESS_KEY, p);
}

/** Explicit reset of the solved list (only offered for an unreadable record). */
export function resetProgress(storage: Storage | null = defaultStorage()): void {
  if (storage === null) return;
  try {
    storage.removeItem(PROGRESS_KEY);
  } catch {
    /* ignore */
  }
  blocked(storage).delete(PROGRESS_KEY);
}

/**
 * Records a fully correct solve. A first solve sets solveCount 1; a replay keeps the puzzle solved,
 * increments solveCount and keeps the minimum time.
 */
export function recordSolve(p: SudokuProgressV1, id: PuzzleId, timeMs: number, nowIso: string): SudokuProgressV1 {
  const prev = p.solved[id];
  const entry: SolvedEntry = prev
    ? { firstSolvedAt: prev.firstSolvedAt, bestTimeMs: Math.min(prev.bestTimeMs, timeMs), solveCount: prev.solveCount + 1 }
    : { firstSolvedAt: nowIso, bestTimeMs: timeMs, solveCount: 1 };
  return { schemaVersion: 1, solved: { ...p.solved, [id]: entry } };
}

/** Deletes only the keys prefixed `<gameId>:`. */
export function resetGame(gameId: string, storage: Storage | null = defaultStorage()): void {
  if (storage === null || gameId === "") return;
  const prefix = `${gameId}:`;
  const doomed: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k !== null && k.startsWith(prefix)) doomed.push(k);
  }
  for (const k of doomed) storage.removeItem(k);
  blockedByStorage.delete(storage);
}

export type { Notes };
