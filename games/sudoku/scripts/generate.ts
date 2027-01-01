// Seeded puzzle bank generator. Run once locally: `npx tsx games/sudoku/scripts/generate.ts`.
// Output is committed; CI verifies the bank and never regenerates it.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { countSolutions } from "../src/search";
import { grade } from "../src/logic";
import type { Digit, Grid, GivenString, Level, Puzzle, PuzzleId } from "../src/types";
import { givensFromGrid } from "../src/types";

export const SEED = 20270101;
export const PER_LEVEL = 1000;
export const LEVELS: readonly Level[] = ["beginner", "easy", "medium", "hard", "expert"];
// Target given counts used to steer each level (removal stops at the target or when uniqueness blocks it).
const TARGETS: Record<Level, readonly number[]> = {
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
export function randomSolvedGrid(rng: () => number): (Digit | null)[] {
  const g: number[] = new Array(81).fill(0);
  const ok = (i: number, d: number) => {
    const r = Math.floor(i / 9);
    const c = i % 9;
    for (let k = 0; k < 9; k++) {
      if (g[r * 9 + k] === d || g[k * 9 + c] === d) return false;
    }
    const br = r - (r % 3);
    const bc = c - (c % 3);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (g[(br + y) * 9 + bc + x] === d) return false;
    return true;
  };
  const fill = (i: number): boolean => {
    if (i === 81) return true;
    for (const d of shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], rng)) {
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
export function carve(solved: (Digit | null)[], target: number, rng: () => number): (Digit | null)[] {
  const grid = solved.slice();
  let givens = 81;
  for (const i of shuffle(Array.from({ length: 81 }, (_, k) => k), rng)) {
    if (givens <= target) break;
    const keep = grid[i]!;
    grid[i] = null;
    if (countSolutions(grid as unknown as Grid) === 1) givens--;
    else grid[i] = keep;
  }
  return grid;
}

export function generateBank(seed = SEED, perLevel = PER_LEVEL, log = false): Puzzle[] {
  const rng = makeRng(seed);
  const buckets = new Map<Level, Puzzle[]>(LEVELS.map((l) => [l, []]));
  const seen = new Set<string>();
  let attempts = 0;
  const needed = () => LEVELS.filter((l) => buckets.get(l)!.length < perLevel);
  for (let todo = needed(); todo.length > 0; todo = needed()) {
    attempts++;
    // Steer toward a level that still needs puzzles.
    const want = todo[Math.floor(rng() * todo.length)]!;
    const targets = TARGETS[want];
    const target = targets[Math.floor(rng() * targets.length)]!;
    const givens = givensFromGrid(carve(randomSolvedGrid(rng), target, rng) as unknown as Grid);
    if (seen.has(givens)) continue;
    const g = grade({ givens });
    if (g.kind !== "graded") continue;
    const bucket = buckets.get(g.level)!;
    if (bucket.length >= perLevel) continue;
    seen.add(givens);
    const id = `${g.level}-${String(bucket.length + 1).padStart(4, "0")}` as PuzzleId;
    bucket.push({ id, level: g.level, givens: givens as GivenString, techniques: g.techniques });
    if (log && attempts % 500 === 0) {
      console.error(`attempts=${attempts} ` + LEVELS.map((l) => `${l}=${buckets.get(l)!.length}`).join(" "));
    }
  }
  return LEVELS.flatMap((l) => buckets.get(l)!);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const bank = generateBank(SEED, PER_LEVEL, true);
  const out = fileURLToPath(new URL("../src/puzzles.json", import.meta.url));
  writeFileSync(out, JSON.stringify(bank) + "\n");
  console.error(`wrote ${bank.length} puzzles to ${out}`);
}
