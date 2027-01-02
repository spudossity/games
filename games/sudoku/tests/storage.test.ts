import { describe, expect, it } from "vitest";
import { purgeRemovedGames } from "../../../hub/src/hub";
import { newGame } from "../src/game";
import {
  loadProgress,
  loadSettings,
  loadSudokuPuzzle,
  migrateSudokuProgress,
  migrateSudokuPuzzle,
  recordSolve,
  resetGame,
  resetSudokuPuzzle,
  saveProgress,
  saveSettings,
  saveSudokuPuzzle,
  type SudokuProgressV1,
  type SudokuPuzzleRecord,
} from "../src/storage";
import type { PuzzleId } from "../src/types";

class MemoryStorage implements Storage {
  data = new Map<string, string>();
  failWrites = false;
  get length() {
    return this.data.size;
  }
  clear() {
    this.data.clear();
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  setItem(k: string, v: string) {
    if (this.failWrites) throw new DOMException("full", "QuotaExceededError");
    this.data.set(k, v);
  }
}

const id = "M-0421" as PuzzleId;
const record = (puzzleId = id): SudokuPuzzleRecord => ({
  schemaVersion: 1,
  state: newGame(puzzleId),
  completed: false,
  updatedAt: "2027-01-01T00:00:00.000Z",
});

describe("AC19 key prefixes", () => {
  it("saves under sudoku: keys only", () => {
    const st = new MemoryStorage();
    saveSudokuPuzzle(record(), st);
    saveSettings({ schemaVersion: 1, highlightConflicts: true, lastPuzzleId: id }, st);
    saveProgress({ schemaVersion: 1, solved: {} }, st);
    expect([...st.data.keys()].sort()).toEqual(["sudoku:progress", "sudoku:puzzle:M-0421", "sudoku:settings"]);
  });

  it("resetGame deletes only its own prefix", () => {
    const st = new MemoryStorage();
    saveSudokuPuzzle(record(), st);
    st.setItem("sudoku2:x", "1");
    st.setItem("other:puzzle", "1");
    st.setItem("hub:known-games", "[]");
    resetGame("sudoku", st);
    expect([...st.data.keys()].sort()).toEqual(["hub:known-games", "other:puzzle", "sudoku2:x"]);
  });

  it("removing the game from the catalog purges sudoku: keys on the next hub launch", () => {
    const st = new MemoryStorage();
    saveSudokuPuzzle(record(), st);
    saveProgress({ schemaVersion: 1, solved: {} }, st);
    st.setItem("other:keep", "1");
    const entry = (i: string) => ({ id: i, name: i, path: `/games/${i}/`, icon: `/games/${i}/i.svg`, description: "d" });
    purgeRemovedGames(st, [entry("sudoku"), entry("other")]);
    expect(st.getItem("sudoku:progress")).not.toBeNull();
    purgeRemovedGames(st, [entry("other")]);
    expect([...st.data.keys()].filter((k) => k.startsWith("sudoku:"))).toEqual([]);
    expect(st.getItem("other:keep")).toBe("1");
    expect(st.getItem("hub:known-games")).toBe('["other"]');
  });
});

describe("AC26 unknown, newer or corrupt records", () => {
  const cases: [string, string, "newer" | "unknown" | "corrupt"][] = [
    ["newer version", JSON.stringify({ ...record(), schemaVersion: 2, extra: true }), "newer"],
    ["unknown version", JSON.stringify({ ...record(), schemaVersion: "x" }), "unknown"],
    ["version 0", JSON.stringify({ ...record(), schemaVersion: 0 }), "unknown"],
    ["bad JSON", "{not json", "corrupt"],
    ["a JSON array", "[1,2]", "corrupt"],
    ["null", "null", "corrupt"],
    ["bad shape", JSON.stringify({ schemaVersion: 1, state: { cells: [] }, completed: false, updatedAt: "" }), "corrupt"],
  ];
  for (const [name, raw, reason] of cases) {
    it(`${name}: read-only, no throw, stored value untouched, autosave blocked`, () => {
      const st = new MemoryStorage();
      st.setItem(`sudoku:puzzle:${id}`, raw);
      const loaded = loadSudokuPuzzle(id, st);
      expect(loaded).toEqual({ kind: "read-only", reason, raw });
      expect(saveSudokuPuzzle(record(), st)).toBe("blocked");
      expect(st.getItem(`sudoku:puzzle:${id}`)).toBe(raw);
      // Other puzzles keep saving.
      expect(saveSudokuPuzzle(record("E-0001" as PuzzleId), st)).toBe("saved");
    });
  }

  it("explicit reset replaces only that key and lifts the block", () => {
    const st = new MemoryStorage();
    st.setItem(`sudoku:puzzle:${id}`, "garbage");
    st.setItem("sudoku:puzzle:E-0001", "keep");
    loadSudokuPuzzle(id, st);
    resetSudokuPuzzle(id, st);
    expect(st.getItem("sudoku:puzzle:E-0001")).toBe("keep");
    expect(saveSudokuPuzzle(record(), st)).toBe("saved");
  });

  it("migrateSudokuPuzzle never throws on any input", () => {
    for (const v of [undefined, null, 0, "s", [], {}, { schemaVersion: 1 }, { schemaVersion: 1, state: null }, Symbol.iterator]) {
      expect(() => migrateSudokuPuzzle(v)).not.toThrow();
      expect(migrateSudokuPuzzle(v).kind).toBe("read-only");
    }
  });

  it("corrupt or newer progress and settings do not crash or get overwritten", () => {
    const st = new MemoryStorage();
    st.setItem("sudoku:progress", JSON.stringify({ schemaVersion: 9, solved: {} }));
    st.setItem("sudoku:settings", "][");
    expect(loadProgress(st).kind).toBe("read-only");
    expect(loadSettings(st).kind).toBe("read-only");
    expect(saveProgress({ schemaVersion: 1, solved: {} }, st)).toBe("blocked");
    expect(saveSettings({ schemaVersion: 1, highlightConflicts: false, lastPuzzleId: null }, st)).toBe("blocked");
    expect(st.getItem("sudoku:progress")).toBe(JSON.stringify({ schemaVersion: 9, solved: {} }));
    expect(st.getItem("sudoku:settings")).toBe("][");
  });
});

describe("small-grid saved games are validated by shape", () => {
  const rec = (puzzleId: string, cells: unknown[], past: unknown[] = []) =>
    migrateSudokuPuzzle({
      schemaVersion: 1,
      state: { puzzleId, cells, past, future: [] },
      completed: false,
      updatedAt: "2027-01-01T00:00:00.000Z",
    });
  const empty = { value: null, notes: 0 };
  const fill = (n: number) => Array.from({ length: n }, () => empty);

  it("accepts size² cells for T, S and 9×9 ids and rejects other lengths", () => {
    expect(rec("T-0001", fill(16)).kind).toBe("ok");
    expect(rec("S-0001", fill(36)).kind).toBe("ok");
    expect(rec("B-0001", fill(81)).kind).toBe("ok");
    expect(rec("T-0001", fill(81)).kind).toBe("read-only");
    expect(rec("S-0001", fill(16)).kind).toBe("read-only");
    expect(rec("B-0001", fill(36)).kind).toBe("read-only");
  });

  it("rejects digits, notes and move indexes outside the shape", () => {
    const cells = (c: unknown) => [c, ...fill(15)];
    expect(rec("T-0001", cells({ value: 4, notes: 0 })).kind).toBe("ok");
    expect(rec("T-0001", cells({ value: 5, notes: 0 })).kind).toBe("read-only");
    expect(rec("T-0001", cells({ value: null, notes: 15 })).kind).toBe("ok");
    expect(rec("T-0001", cells({ value: null, notes: 16 })).kind).toBe("read-only");
    const move = (cell: number) => [[{ cell, before: empty, after: { value: 1, notes: 0 } }]];
    expect(rec("T-0001", fill(16), move(15)).kind).toBe("ok");
    expect(rec("T-0001", fill(16), move(16)).kind).toBe("read-only");
    expect(rec("S-0001", fill(36), move(35)).kind).toBe("ok");
    expect(rec("S-0001", fill(36), move(36)).kind).toBe("read-only");
  });
});

describe("saving", () => {
  it("round-trips a record", () => {
    const st = new MemoryStorage();
    const r = record();
    expect(saveSudokuPuzzle(r, st)).toBe("saved");
    expect(loadSudokuPuzzle(id, st)).toEqual({ kind: "ok", value: r, migrated: false });
  });

  it("a quota error reports failed and does not throw", () => {
    const st = new MemoryStorage();
    st.failWrites = true;
    expect(saveSudokuPuzzle(record(), st)).toBe("failed");
  });

  it("missing storage degrades to in-memory play", () => {
    expect(saveSudokuPuzzle(record(), null)).toBe("failed");
    expect(loadSudokuPuzzle(id, null)).toEqual({ kind: "empty" });
  });
});

describe("solved progress", () => {
  const empty: SudokuProgressV1 = { schemaVersion: 1, solved: {} };

  it("a first solve records solveCount 1", () => {
    const p = recordSolve(empty, id, 90_000, "2027-01-01T10:00:00.000Z");
    expect(p.solved[id]).toEqual({ firstSolvedAt: "2027-01-01T10:00:00.000Z", bestTimeMs: 90_000, solveCount: 1 });
  });

  it("a replay stays solved, increments solveCount and keeps the minimum time", () => {
    let p = recordSolve(empty, id, 90_000, "2027-01-01T10:00:00.000Z");
    p = recordSolve(p, id, 120_000, "2027-01-02T10:00:00.000Z");
    expect(p.solved[id]).toEqual({ firstSolvedAt: "2027-01-01T10:00:00.000Z", bestTimeMs: 90_000, solveCount: 2 });
    p = recordSolve(p, id, 60_000, "2027-01-03T10:00:00.000Z");
    expect(p.solved[id]!.bestTimeMs).toBe(60_000);
    expect(p.solved[id]!.solveCount).toBe(3);
  });

  it("progress persists and reloads (survives an app update)", () => {
    const st = new MemoryStorage();
    const p = recordSolve(empty, id, 5000, "2027-01-01T10:00:00.000Z");
    expect(saveProgress(p, st)).toBe("saved");
    expect(loadProgress(st)).toEqual({ kind: "ok", value: p, migrated: false });
  });

  it("rejects malformed solved entries as corrupt instead of crashing", () => {
    for (const solved of [{ "Z-1": {} }, { "M-0421": { firstSolvedAt: "x", bestTimeMs: -1, solveCount: 1 } }, { "M-0421": { firstSolvedAt: "x", bestTimeMs: 1, solveCount: 0 } }]) {
      expect(migrateSudokuProgress({ schemaVersion: 1, solved }).kind).toBe("read-only");
    }
  });

  it("restart does not touch sudoku:progress (the reducer has no access to it)", () => {
    const st = new MemoryStorage();
    const p = recordSolve(empty, id, 5000, "2027-01-01T10:00:00.000Z");
    saveProgress(p, st);
    saveSudokuPuzzle(record(), st);
    const before = st.getItem("sudoku:progress");
    saveSudokuPuzzle(record(), st); // what a restart persists
    expect(st.getItem("sudoku:progress")).toBe(before);
  });
});
