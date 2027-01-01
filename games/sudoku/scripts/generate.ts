// Seeded puzzle bank generator. Run once locally: `npx tsx games/sudoku/scripts/generate.ts`.
// Output is committed; CI verifies the bank and never regenerates it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { countSolutions } from "../src/search";
import { grade } from "../src/logic";
import type { Digit, Grid, GivenString, Level, Puzzle, PuzzleId } from "../src/types";
import { givensFromGrid } from "../src/types";

export const SEED = 20270101;
export const PER_LEVEL = 1000;
// r1: still 9×9 only; r2 parametrizes this by Shape and reuses the bank.ts constants.
type Level9 = Exclude<Level, "tiny" | "small">;
export const LETTER: Record<Level, string> = {
  tiny: "T",
  small: "S",
  beginner: "B",
  easy: "E",
  medium: "M",
  hard: "H",
  expert: "X",
};
export const LEVELS: readonly Level9[] = ["beginner", "easy", "medium", "hard", "expert"];
// Target given counts used to steer each level (removal stops at the target or when uniqueness blocks it).
const TARGETS: Record<Level9, readonly number[]> = {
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

/**
 * Append-only: every puzzle in `existing` is kept untouched (id, level, givens, techniques).
 * New puzzles get the next unused index per letter; an id is never reassigned, removed or reused.
 */
export function generateBank(seed = SEED, perLevel = PER_LEVEL, log = false, existing: readonly Puzzle[] = []): Puzzle[] {
  const rng = makeRng(seed);
  const buckets = new Map<Level, Puzzle[]>(LEVELS.map((l) => [l, existing.filter((p) => p.level === l)]));
  const next = new Map<Level, number>(
    LEVELS.map((l) => [l, Math.max(0, ...buckets.get(l)!.map((p) => Number(p.id.slice(2))))]),
  );
  const seen = new Set<string>(existing.map((p) => p.givens));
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
    const n = next.get(g.level)! + 1;
    next.set(g.level, n);
    const id = `${LETTER[g.level]}-${String(n).padStart(4, "0")}` as PuzzleId;
    bucket.push({ id, level: g.level, givens: givens as GivenString, techniques: g.techniques });
    if (log && attempts % 500 === 0) {
      console.error(`attempts=${attempts} ` + LEVELS.map((l) => `${l}=${buckets.get(l)!.length}`).join(" "));
    }
  }
  return LEVELS.flatMap((l) => buckets.get(l)!);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // Optional argv[2]: new per-level total (>= existing count). Without it an existing bank is left as is.
  const perLevel = process.argv[2] ? Number(process.argv[2]) : PER_LEVEL;
  const out = fileURLToPath(new URL("../src/puzzles.json", import.meta.url));
  const snapPath = fileURLToPath(new URL("../puzzles/bank.snapshot.json", import.meta.url));
  const existing: Puzzle[] = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : [];
  const bank = generateBank(SEED, perLevel, true, existing);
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
