// Backtracking solver: counts solutions (stopping at 2) and computes the unique solution.
import type { Digit, Grid, SolvedGrid } from "./types";

const ROW = (i: number) => Math.floor(i / 9);
const COL = (i: number) => i % 9;
const BOX = (i: number) => Math.floor(ROW(i) / 3) * 3 + Math.floor(COL(i) / 3);

const popcount = (n: number) => {
  let c = 0;
  for (; n; n &= n - 1) c++;
  return c;
};

/** Returns the number of solutions, capped at 2. Grids with conflicting givens have 0. */
function search(grid: Grid, onSolution?: (vals: Int8Array) => void): 0 | 1 | 2 {
  const vals = new Int8Array(81);
  const rows = new Int32Array(9);
  const cols = new Int32Array(9);
  const boxes = new Int32Array(9);
  for (let i = 0; i < 81; i++) {
    const d = grid[i];
    if (d === null || d === undefined) continue;
    const bit = 1 << (d - 1);
    if (rows[ROW(i)]! & bit || cols[COL(i)]! & bit || boxes[BOX(i)]! & bit) return 0;
    rows[ROW(i)]! |= bit;
    cols[COL(i)]! |= bit;
    boxes[BOX(i)]! |= bit;
    vals[i] = d;
  }
  let count = 0;
  const rec = (): boolean => {
    // Pick the empty cell with the fewest candidates.
    let best = -1;
    let bestMask = 0;
    let bestN = 10;
    for (let i = 0; i < 81; i++) {
      if (vals[i]) continue;
      const mask = ~(rows[ROW(i)]! | cols[COL(i)]! | boxes[BOX(i)]!) & 511;
      const n = popcount(mask);
      if (n < bestN) {
        best = i;
        bestMask = mask;
        bestN = n;
        if (n <= 1) break;
      }
    }
    if (best === -1) {
      count++;
      onSolution?.(vals);
      return count >= 2;
    }
    for (let d = 1; d <= 9; d++) {
      const bit = 1 << (d - 1);
      if (!(bestMask & bit)) continue;
      vals[best] = d;
      rows[ROW(best)]! |= bit;
      cols[COL(best)]! |= bit;
      boxes[BOX(best)]! |= bit;
      const stop = rec();
      rows[ROW(best)]! &= ~bit;
      cols[COL(best)]! &= ~bit;
      boxes[BOX(best)]! &= ~bit;
      vals[best] = 0;
      if (stop) return true;
    }
    return false;
  };
  rec();
  return count as 0 | 1 | 2;
}

export function countSolutions(grid: Grid): 0 | 1 | 2 {
  return search(grid);
}

export function solve(grid: Grid): SolvedGrid | null {
  let found: Digit[] | null = null;
  const n = search(grid, (vals) => {
    found = Array.from(vals) as Digit[];
  });
  return n === 1 ? (found as unknown as SolvedGrid) : null;
}
