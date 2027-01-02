import { describe, expect, it } from "vitest";
import bankJson from "../src/puzzles.json";
import snapshotJson from "../puzzles/bank.snapshot.json";
import { countSolutions } from "../src/search";
import { grade } from "../src/logic";
import { createHash } from "node:crypto";
import { SHAPES, gridFromGivens, parseGivenString, parseLevel, parsePuzzleIdFormat } from "../src/types";
import type { GivenString, Level } from "../src/types";

interface Rec {
  id: string;
  level: string;
  givens: string;
  techniques: string[];
}
const allBank = bankJson as Rec[];
const isSmall = (p: Rec) => p.level === "tiny" || p.level === "small";
// The original 9×9 bank; Tiny and Small entries are appended after it and tested separately below.
const bank = allBank.filter((p) => !isSmall(p));
const smallBank = allBank.filter(isSmall);
const LEVELS: Level[] = ["beginner", "easy", "medium", "hard", "expert"];

// Pure checks, shared with the negative tests below.
function uniquenessFailures(puzzles: readonly { givens: string }[]): number[] {
  const bad: number[] = [];
  puzzles.forEach((p, i) => {
    const g = parseGivenString(p.givens);
    if (g === null || countSolutions(gridFromGivens(g)) !== 1) bad.push(i);
  });
  return bad;
}
function duplicateGivens(puzzles: readonly { givens: string }[]): string[] {
  const seen = new Set<string>();
  const dups: string[] = [];
  for (const p of puzzles) {
    if (seen.has(p.givens)) dups.push(p.givens);
    seen.add(p.givens);
  }
  return dups;
}

type Snap = Record<string, { level: string; givens: string }>;
const snapshot = snapshotJson as Snap;

// Every snapshot id must still exist in the bank with the same level and givens. Extra bank ids are fine.
function appendOnlyViolations(snap: Snap, puzzles: readonly { id: string; level: string; givens: string }[]): string[] {
  const byId = new Map(puzzles.map((p) => [p.id, p]));
  const bad: string[] = [];
  for (const [id, s] of Object.entries(snap)) {
    const p = byId.get(id);
    if (!p) bad.push(`${id}: missing`);
    else if (p.level !== s.level) bad.push(`${id}: level changed`);
    else if (p.givens !== s.givens) bad.push(`${id}: givens changed`);
  }
  return bad;
}

describe("puzzle ids", () => {
  it("every id matches /^[BEMHX]-\\d{4}$/ and the letter matches the level", () => {
    const letter: Record<string, string> = { beginner: "B", easy: "E", medium: "M", hard: "H", expert: "X" };
    for (const p of bank) {
      expect(p.id).toMatch(/^[BEMHX]-\d{4}$/);
      expect(p.id[0]).toBe(letter[p.level]);
    }
  });

  it("ids are unique", () => {
    expect(new Set(bank.map((p) => p.id)).size).toBe(bank.length);
  });
});

describe("append-only guard", () => {
  it("append-only: snapshot ids keep their level and givens", () => {
    expect(Object.keys(snapshot).length).toBeGreaterThanOrEqual(5000);
    expect(appendOnlyViolations(snapshot, allBank)).toEqual([]);
  });

  it("append-only: new ids are allowed", () => {
    const extra = { id: "B-9999", level: "beginner", givens: "1".repeat(81) };
    expect(appendOnlyViolations(snapshot, [...allBank, extra])).toEqual([]);
  });

  it("append-only: missing snapshot id fails", () => {
    expect(appendOnlyViolations(snapshot, allBank.slice(1))).toEqual([`${allBank[0]!.id}: missing`]);
  });

  it("append-only: changed level fails", () => {
    const changed = allBank.map((p, i) => (i === 0 ? { ...p, level: "expert" } : p));
    expect(appendOnlyViolations(snapshot, changed)).toEqual([`${allBank[0]!.id}: level changed`]);
  });

  it("append-only: changed givens fail", () => {
    const changed = allBank.map((p, i) => (i === 0 ? { ...p, givens: "0".repeat(81) } : p));
    expect(appendOnlyViolations(snapshot, changed)).toEqual([`${allBank[0]!.id}: givens changed`]);
  });
});

describe("puzzle bank", () => {
  it("bank shape: 5,000 9×9 puzzles plus 1,500 small-grid puzzles, with only id, level, givens, techniques", () => {
    expect(bank).toHaveLength(5000);
    expect(allBank).toHaveLength(6500);
    for (const p of allBank) {
      expect(Object.keys(p).sort()).toEqual(["givens", "id", "level", "techniques"]);
      expect(parsePuzzleIdFormat(p.id)).not.toBeNull();
      const level = parseLevel(p.level);
      expect(level).not.toBeNull();
      expect(parseGivenString(p.givens, SHAPES[level!])).not.toBeNull();
    }
    expect(new Set(allBank.map((p) => p.id)).size).toBe(allBank.length);
  });

  it("AC4: every puzzle has exactly one solution", () => {
    expect(uniquenessFailures(bank)).toEqual([]);
  });

  it("AC5: no duplicate givens strings", () => {
    expect(duplicateGivens(bank)).toEqual([]);
  });

  it("AC6: exactly 1,000 puzzles per level in the initial bank", () => {
    for (const level of LEVELS) {
      expect(bank.filter((p) => p.level === level)).toHaveLength(1000);
    }
  });

  it("AC7: stored level and techniques equal the recomputed grade()", () => {
    const mismatches: string[] = [];
    for (const p of bank) {
      const g = grade({ givens: p.givens as never });
      if (g.kind !== "graded" || g.level !== p.level || g.techniques.join() !== p.techniques.join()) {
        mismatches.push(p.id);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("AC8 (storage): the bank stores no solutions", () => {
    for (const p of bank) {
      expect(Object.keys(p).sort()).toEqual(["givens", "id", "level", "techniques"]);
      expect(p.givens).toMatch(/^[0-9]{81}$/);
      expect(p.givens).toContain("0"); // a fully filled grid would be a solution
    }
  });

  it("AC45 original bank and snapshot are unchanged", () => {
    // The original 5,000 entries, serialized in bank order, are pinned; the snapshot holds every old id.
    const original = allBank.slice(0, 5000);
    expect(original.every((p) => !isSmall(p))).toBe(true);
    const sha = createHash("sha256").update(JSON.stringify(original)).digest("hex");
    expect(sha).toBe("c00a23e92ae525192afc9c92956f74aaa1c3dbc094daaf7443f2a422e9af5f6b");
    for (const p of original) expect(snapshot[p.id], p.id).toEqual({ level: p.level, givens: p.givens });
    expect(appendOnlyViolations(snapshot, allBank)).toEqual([]);
  });

  it("AC46 small-grid puzzles have one solution", () => {
    for (const level of ["tiny", "small"] as const) {
      const entries = smallBank.filter((p) => p.level === level);
      expect(entries).toHaveLength(level === "tiny" ? 500 : 1000);
      const shape = SHAPES[level];
      const bad = entries.filter((p) => {
        const g = parseGivenString(p.givens, shape);
        return g === null || countSolutions(gridFromGivens(g), shape) !== 1;
      });
      expect(bad).toEqual([]);
    }
    expect(duplicateGivens(smallBank)).toEqual([]);
  });

  it("AC47 small-grid givens are within the band", () => {
    const band = { tiny: [8, 10, 16], small: [18, 22, 36] } as const;
    for (const p of smallBank) {
      const [min, max, len] = band[p.level as "tiny" | "small"];
      expect(p.id[0]).toBe(p.level === "tiny" ? "T" : "S");
      expect(p.givens, p.id).toHaveLength(len);
      expect(parseGivenString(p.givens, SHAPES[p.level as Level]), p.id).not.toBeNull();
      const n = [...p.givens].filter((ch) => ch !== "0").length;
      expect(n, p.id).toBeGreaterThanOrEqual(min);
      expect(n, p.id).toBeLessThanOrEqual(max);
    }
  });

  it("AC48 small-grid puzzles are solvable by singles", () => {
    const bad: string[] = [];
    for (const p of smallBank) {
      const g = grade({ givens: p.givens as GivenString }, SHAPES[p.level as Level]);
      const ok =
        g.kind === "graded" &&
        g.level === p.level &&
        g.techniques.every((t) => t === "naked-single" || t === "hidden-single") &&
        g.techniques.join() === p.techniques.join();
      if (!ok) bad.push(p.id);
    }
    expect(bad).toEqual([]);
  });

  it("negative: duplicate check fails on a duplicate entry", () => {
    const first = bank[0]!;
    expect(duplicateGivens([first, { givens: first.givens }])).toEqual([first.givens]);
  });

  it("negative: uniqueness check fails on an empty grid", () => {
    expect(uniquenessFailures([{ givens: "0".repeat(81) }])).toEqual([0]);
  });
});
