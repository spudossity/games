import { describe, expect, it } from "vitest";
import { BANK, BY_LEVEL, getPuzzle, parsePuzzleId } from "../src/bank";
import {
  UNDO_CAP,
  boardGrid,
  computeHint,
  conflictCells,
  isSolved,
  newGame,
  openPuzzle,
  reduce,
  type Action,
  type Session,
} from "../src/game";
import type { CellIndex, Digit, GameState, PuzzleId } from "../src/types";

const ci = (n: number) => n as CellIndex;
const session: Session = openPuzzle(getPuzzle("B-0001" as PuzzleId));
const emptyCells = (s: Session) => [...Array(81).keys()].filter((i) => s.givens[i] === null);
const given = [...Array(81).keys()].find((i) => session.givens[i] !== null)!;
const [e0, e1] = emptyCells(session) as [number, number];
const wrongDigit = (i: number) => ((session.solution[i]! % 9) + 1) as Digit;

function run(s: Session, state: GameState, ...actions: Action[]): GameState {
  return actions.reduce((st, a) => reduce(s, st, a), state);
}
const fresh = () => newGame(session.puzzle.id);

describe("reducer: entries, erase and givens", () => {
  it("enters and clears a digit", () => {
    const s = run(session, fresh(), { type: "digit", cell: ci(e0), digit: 5 });
    expect(s.cells[e0]).toEqual({ value: 5, notes: 0 });
    const cleared = run(session, s, { type: "erase", cell: ci(e0) });
    expect(cleared.cells[e0]).toEqual({ value: null, notes: 0 });
  });

  it("never changes a given cell", () => {
    const st = fresh();
    for (const a of [
      { type: "digit", cell: ci(given), digit: 1 },
      { type: "note", cell: ci(given), digit: 1 },
      { type: "erase", cell: ci(given) },
    ] as Action[]) {
      expect(reduce(session, st, a)).toBe(st);
    }
  });

  it("entering a digit clears that digit from peer notes, in the same undo step", () => {
    const peer = emptyCells(session).find((i) => i !== e0 && (Math.floor(i / 9) === Math.floor(e0 / 9)))!;
    let s = run(session, fresh(), { type: "note", cell: ci(peer), digit: 7 }, { type: "note", cell: ci(peer), digit: 2 });
    s = run(session, s, { type: "digit", cell: ci(e0), digit: 7 });
    expect(s.cells[peer]!.notes).toBe(1 << 1); // only the 2 remains
    s = run(session, s, { type: "undo" });
    expect(s.cells[peer]!.notes).toBe((1 << 1) | (1 << 6));
    expect(s.cells[e0]!.value).toBeNull();
  });
});

describe("notes", () => {
  it("toggles pencil notes per cell and erase clears them", () => {
    let s = run(session, fresh(), { type: "note", cell: ci(e0), digit: 3 }, { type: "note", cell: ci(e0), digit: 9 });
    expect(s.cells[e0]).toEqual({ value: null, notes: (1 << 2) | (1 << 8) });
    s = run(session, s, { type: "note", cell: ci(e0), digit: 3 });
    expect(s.cells[e0]!.notes).toBe(1 << 8);
    s = run(session, s, { type: "erase", cell: ci(e0) });
    expect(s.cells[e0]!.notes).toBe(0);
  });

  it("a filled cell has no notes and ignores note toggles", () => {
    const s = run(session, fresh(), { type: "digit", cell: ci(e0), digit: 4 });
    expect(reduce(session, s, { type: "note", cell: ci(e0), digit: 1 })).toBe(s);
  });
});

describe("conflicts toggle", () => {
  it("flags repeated digits in a unit (givens included) and none on a clean board", () => {
    expect(conflictCells(boardGrid(session.givens, fresh())).size).toBe(0);
    const g = session.givens;
    const sameRowGiven = [...Array(9).keys()]
      .map((c) => Math.floor(e0 / 9) * 9 + c)
      .find((i) => g[i] !== null)!;
    const s = run(session, fresh(), { type: "digit", cell: ci(e0), digit: g[sameRowGiven]! });
    const conflicts = conflictCells(boardGrid(g, s));
    expect(conflicts.has(e0)).toBe(true);
    expect(conflicts.has(sameRowGiven)).toBe(true);
  });
});

describe("undo / redo", () => {
  it("covers entries, notes, erase and restart, and a new move clears redo", () => {
    let s = run(
      session,
      fresh(),
      { type: "digit", cell: ci(e0), digit: 5 },
      { type: "note", cell: ci(e1), digit: 2 },
      { type: "erase", cell: ci(e0) },
    );
    expect(s.past).toHaveLength(3);
    s = run(session, s, { type: "undo" });
    expect(s.cells[e0]!.value).toBe(5);
    s = run(session, s, { type: "undo" }, { type: "undo" });
    expect(s.cells[e0]!.value).toBeNull();
    expect(s.cells[e1]!.notes).toBe(0);
    s = run(session, s, { type: "redo" });
    expect(s.cells[e0]!.value).toBe(5);
    s = run(session, s, { type: "digit", cell: ci(e1), digit: 1 });
    expect(s.future).toHaveLength(0);

    const before = s.cells;
    s = run(session, s, { type: "restart" });
    expect(s.cells.every((c) => c.value === null && c.notes === 0)).toBe(true);
    s = run(session, s, { type: "undo" });
    expect(s.cells).toEqual(before);
    s = run(session, s, { type: "redo" });
    expect(s.cells.every((c) => c.value === null)).toBe(true);
  });

  it("undo and redo at the ends are no-ops", () => {
    const st = fresh();
    expect(reduce(session, st, { type: "undo" })).toBe(st);
    expect(reduce(session, st, { type: "redo" })).toBe(st);
  });

  it("caps history at 100 moves", () => {
    let s = fresh();
    for (let i = 0; i < UNDO_CAP + 20; i++) {
      s = run(session, s, { type: "note", cell: ci(e0), digit: ((i % 9) + 1) as Digit });
    }
    expect(s.past).toHaveLength(UNDO_CAP);
  });
});

describe("hints", () => {
  it("names a technique, and applying it is undoable", () => {
    const hint = computeHint(session, fresh());
    expect(hint.kind).toBe("step");
    if (hint.kind !== "step") return;
    expect(hint.explanation.length).toBeGreaterThan(10);
    expect(hint.step.cells.length).toBeGreaterThan(0);
    const applied = reduce(session, fresh(), { type: "hint" });
    expect(applied).not.toBe(fresh());
    if (hint.step.kind === "place") {
      const p = hint.step.placements[0];
      expect(applied.cells[p.cell]!.value).toBe(p.digit);
      expect(p.digit).toBe(session.solution[p.cell]);
    }
    const undone = reduce(session, applied, { type: "undo" });
    expect(undone.cells).toEqual(fresh().cells);
  });

  it("applying hints repeatedly always makes progress and solves a puzzle", () => {
    for (const puzzle of [BY_LEVEL.beginner[0]!, BY_LEVEL.medium[0]!, BY_LEVEL.hard[0]!]) {
      const s = openPuzzle(puzzle);
      let st = newGame(puzzle.id);
      for (let n = 0; n < 2000 && !isSolved(s, st); n++) {
        const next = reduce(s, st, { type: "hint" });
        expect(next).not.toBe(st);
        st = next;
      }
      expect(isSolved(s, st)).toBe(true);
    }
  });

  it("points at a wrong entry instead of deriving a step", () => {
    const s = run(session, fresh(), { type: "digit", cell: ci(e0), digit: wrongDigit(e0) });
    const hint = computeHint(session, s);
    expect(hint).toEqual({ kind: "wrong-entry", cells: [e0] });
    expect(reduce(session, s, { type: "hint" })).toBe(s);
  });

  it("reports solved on a solved board", () => {
    let s = fresh();
    for (const i of emptyCells(session)) s = run(session, s, { type: "digit", cell: ci(i), digit: session.solution[i]! });
    expect(isSolved(session, s)).toBe(true);
    expect(computeHint(session, s)).toEqual({ kind: "solved" });
  });
});

describe("editing a filled cell without undo (#51)", () => {
  const other = (i: number) => ((session.solution[i]! % 9) + 1) as Digit;
  const [a, b, c] = emptyCells(session) as [number, number, number];
  const filled = () =>
    run(session, fresh(), { type: "digit", cell: ci(a), digit: 1 }, { type: "digit", cell: ci(b), digit: 2 }, { type: "digit", cell: ci(c), digit: 3 });

  it("S1 overwrites A with a new digit and leaves B and C unchanged", () => {
    const s = run(session, filled(), { type: "digit", cell: ci(a), digit: 7 });
    expect([s.cells[a]!.value, s.cells[b]!.value, s.cells[c]!.value]).toEqual([7, 2, 3]);
  });

  it("S2 overwrites a cell that a hint filled", () => {
    let s = fresh();
    for (let n = 0; n < 60 && !s.cells.some((x) => x.value !== null); n++) s = reduce(session, s, { type: "hint" });
    const cell = s.cells.findIndex((x) => x.value !== null);
    expect(cell).toBeGreaterThanOrEqual(0);
    s = run(session, s, { type: "digit", cell: ci(cell), digit: other(cell) });
    expect(s.cells[cell]!.value).toBe(other(cell));
  });

  it("S3 erase clears a filled cell; note on a filled cell stays a no-op (the UI sends digit instead)", () => {
    const s = filled();
    expect(reduce(session, s, { type: "note", cell: ci(a), digit: 5 })).toBe(s);
    expect(run(session, s, { type: "erase", cell: ci(a) }).cells[a]).toEqual({ value: null, notes: 0 });
  });

  it("S4 a given cannot be overwritten", () => {
    const st = fresh();
    expect(reduce(session, st, { type: "digit", cell: ci(given), digit: other(given) })).toBe(st);
  });

  it("S5 undo reverts only the overwrite, redo reapplies it", () => {
    let s = run(session, filled(), { type: "digit", cell: ci(a), digit: 7 });
    s = run(session, s, { type: "undo" });
    expect([s.cells[a]!.value, s.cells[b]!.value, s.cells[c]!.value]).toEqual([1, 2, 3]);
    s = run(session, s, { type: "redo" });
    expect(s.cells[a]!.value).toBe(7);
  });

  it("S6 conflicts follow the overwrite immediately", () => {
    const peer = emptyCells(session).find((i) => i !== a && Math.floor(i / 9) === Math.floor(a / 9))!;
    let s = run(session, fresh(), { type: "digit", cell: ci(a), digit: 1 }, { type: "digit", cell: ci(peer), digit: 1 });
    expect(conflictCells(boardGrid(session.givens, s)).has(a)).toBe(true);
    const clear = session.solution[a]!; // the solution digit can't clash with a given or the solved peers
    s = run(session, s, { type: "digit", cell: ci(a), digit: clear });
    expect(conflictCells(boardGrid(session.givens, s)).has(a)).toBe(false);
  });
});

describe("solution is computed at open, once", () => {
  it("openPuzzle returns a solution consistent with the givens", () => {
    for (let i = 0; i < 81; i++) {
      if (session.givens[i] !== null) expect(session.solution[i]).toBe(session.givens[i]);
    }
  });
});

describe("puzzle ids", () => {
  it("parsePuzzleId trims, uppercases and requires a bank entry", () => {
    expect(parsePuzzleId("  m-0421 ")).toBe("M-0421");
    expect(parsePuzzleId("X-1000")).toBe("X-1000");
    for (const bad of ["M-421", "M-0000", "M-1001", "Z-0001", "M0421", "", "M-0421x", "constructor", "../x"]) {
      expect(parsePuzzleId(bad)).toBeNull();
    }
  });

  it("AC44 small-grid ids parse strictly", () => {
    expect(parsePuzzleId("T-0001")).toBe("T-0001");
    expect(parsePuzzleId(" s-1000 ")).toBe("S-1000");
    expect(parsePuzzleId("T-0500")).toBe("T-0500");
    for (const bad of ["T-0501", "T-0000", "S-1001", "S-0000", "T-1", "TS-0001", "T0001", "T-0001x", "t-00001", "Q-0001"]) {
      expect(parsePuzzleId(bad)).toBeNull();
    }
    expect(BY_LEVEL.tiny).toHaveLength(500);
    expect(BY_LEVEL.small).toHaveLength(1000);
  });

  it("the same id always gives identical givens", () => {
    expect(getPuzzle("M-0421" as PuzzleId).givens).toBe(BANK.find((p) => p.id === "M-0421")!.givens);
    expect(openPuzzle(getPuzzle("M-0421" as PuzzleId)).puzzle.givens).toBe(getPuzzle("M-0421" as PuzzleId).givens);
  });

  it("opens every puzzle in the bank through openPuzzle with network access disabled", () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (() => {
      calls++;
      throw new Error("network disabled");
    }) as typeof fetch;
    try {
      for (const p of BANK) {
        const s = openPuzzle(p);
        expect(s.solution).toHaveLength(p.givens.length);
      }
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(calls).toBe(0);
    expect(BANK).toHaveLength(6500);
  });
});
