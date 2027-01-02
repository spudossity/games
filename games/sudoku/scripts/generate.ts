// Seeded puzzle bank generator. Run once locally: `npx tsx games/sudoku/scripts/generate.ts`.
// Output is committed; CI verifies the bank and never regenerates it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { countSolutions } from "../src/search";
import { grade } from "../src/logic";
import { ALL_LEVELS, LEVEL_LETTER } from "../src/bank";
import type { Digit, Grid, GivenString, Level, Puzzle, PuzzleId, Shape } from "../src/types";
import { DEFAULT_SHAPE, SHAPES, givensFromGrid } from "../src/types";

export const SEED = 20270101;
/** Bank size per level: 1,000 per 9×9 level, 500 Tiny, 1,000 Small. */
export const PER_LEVEL: Readonly<Record<Level, number>> = {
  tiny: 500,
  small: 1000,
  beginner: 1000,
  easy: 1000,
  medium: 1000,
  hard: 1000,
  expert: 1000,
};
// Target given counts used to steer each level (removal stops at the target or when uniqueness blocks it).
// Tiny and Small targets stay inside their bands (8–10 of 16, 18–22 of 36).
const TARGETS: Record<Level, readonly number[]> = {
  tiny: [8, 9, 10],
  small: [18, 19, 20, 21, 22],
  beginner: [46, 45, 44, 43, 42, 41, 40],
  easy: [39, 38, 36, 34, 32, 30],
  medium: [32, 30, 28, 27, 26],
  hard: [28, 26, 25, 24],
  expert: [26, 25, 24, 23, 22],
};

/** mulberry32 */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

/** Seeded random solved grid via randomized backtracking. */
export function randomSolvedGrid(rng: () => number, shape: Shape = DEFAULT_SHAPE): (Digit | null)[] {
  const { size, boxRows, boxCols } = shape;
  const g: number[] = new Array(size * size).fill(0);
  const digits = Array.from({ length: size }, (_, k) => k + 1);
  const ok = (i: number, d: number) => {
    const r = Math.floor(i / size);
    const c = i % size;
    for (let k = 0; k < size; k++) {
      if (g[r * size + k] === d || g[k * size + c] === d) return false;
    }
    const br = r - (r % boxRows);
    const bc = c - (c % boxCols);
    for (let y = 0; y < boxRows; y++) for (let x = 0; x < boxCols; x++) if (g[(br + y) * size + bc + x] === d) return false;
    return true;
  };
  const fill = (i: number): boolean => {
    if (i === size * size) return true;
    for (const d of shuffle(digits.slice(), rng)) {
      if (!ok(i, d)) continue;
      g[i] = d;
      if (fill(i + 1)) return true;
      g[i] = 0;
    }
    return false;
  };
  fill(0);
  return g as (Digit | null)[];
}

/** Remove cells in seeded random order, keeping a removal only if the solution stays unique. */
export function carve(
  solved: (Digit | null)[],
  target: number,
  rng: () => number,
  shape: Shape = DEFAULT_SHAPE,
): (Digit | null)[] {
  const grid = solved.slice();
  const n = shape.size * shape.size;
  let givens = n;
  for (const i of shuffle(Array.from({ length: n }, (_, k) => k), rng)) {
    if (givens <= target) break;
    const keep = grid[i]!;
    grid[i] = null;
    if (countSolutions(grid as unknown as Grid, shape) === 1) givens--;
    else grid[i] = keep;
  }
  return grid;
}

/**
 * Append-only: every puzzle in `existing` is kept untouched (id, level, givens, techniques) and stays first,
 * in its original order. New puzzles get the next unused index per letter; an id is never reassigned,
 * removed or reused. A puzzle is accepted only if grade() accepts it for its shape (unique solution,
 * given count in band, singles only for Tiny and Small).
 */
export function generateBank(
  seed = SEED,
  perLevel: Readonly<Record<Level, number>> = PER_LEVEL,
  log = false,
  existing: readonly Puzzle[] = [],
): Puzzle[] {
  const rng = makeRng(seed);
  const buckets = new Map<Level, Puzzle[]>(ALL_LEVELS.map((l) => [l, existing.filter((p) => p.level === l)]));
  const next = new Map<Level, number>(
    ALL_LEVELS.map((l) => [l, Math.max(0, ...buckets.get(l)!.map((p) => Number(p.id.slice(2))))]),
  );
  const seen = new Set<string>(existing.map((p) => p.givens));
  const added: Puzzle[] = [];
  let attempts = 0;
  const needed = () => ALL_LEVELS.filter((l) => buckets.get(l)!.length < perLevel[l]);
  for (let todo = needed(); todo.length > 0; todo = needed()) {
    attempts++;
    // Steer toward a level that still needs puzzles.
    const want = todo[Math.floor(rng() * todo.length)]!;
    const shape = SHAPES[want];
    const targets = TARGETS[want];
    const target = targets[Math.floor(rng() * targets.length)]!;
    const givens = givensFromGrid(carve(randomSolvedGrid(rng, shape), target, rng, shape) as unknown as Grid);
    if (seen.has(givens)) continue;
    const g = grade({ givens }, shape);
    if (g.kind !== "graded") continue;
    const bucket = buckets.get(g.level)!;
    if (bucket.length >= perLevel[g.level]) continue;
    seen.add(givens);
    const n = next.get(g.level)! + 1;
    next.set(g.level, n);
    const id = `${LEVEL_LETTER[g.level]}-${String(n).padStart(4, "0")}` as PuzzleId;
    const puzzle = { id, level: g.level, givens: givens as GivenString, techniques: g.techniques };
    bucket.push(puzzle);
    added.push(puzzle);
    if (log && attempts % 500 === 0) {
      console.error(`attempts=${attempts} ` + ALL_LEVELS.map((l) => `${l}=${buckets.get(l)!.length}`).join(" "));
    }
  }
  return [...existing, ...added];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = fileURLToPath(new URL("../src/puzzles.json", import.meta.url));
  const snapPath = fileURLToPath(new URL("../puzzles/bank.snapshot.json", import.meta.url));
  const existing: Puzzle[] = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : [];
  const bank = generateBank(SEED, PER_LEVEL, true, existing);
  writeFileSync(out, JSON.stringify(bank) + "\n");
  // The snapshot only ever grows: keep every existing entry, add the new ones.
  const snap: Record<string, { level: string; givens: string }> = existsSync(snapPath)
    ? JSON.parse(readFileSync(snapPath, "utf8"))
    : {};
  for (const p of bank) snap[p.id] ??= { level: p.level, givens: p.givens };
  const lines = Object.entries(snap).map(([id, v]) => `  ${JSON.stringify(id)}: ${JSON.stringify(v)}`);
  writeFileSync(snapPath, "{\n" + lines.join(",\n") + "\n}\n");
  console.error(`wrote ${bank.length} puzzles (${bank.length - existing.length} new) to ${out}`);
}
