// Backtracking solver: counts solutions (stopping at 2) and computes the unique solution.
import type { Digit, Grid, Shape, SolvedGrid } from "./types";
import { DEFAULT_SHAPE } from "./types";
import { unitsFor } from "./units";

const popcount = (n: number) => {
  let c = 0;
  for (; n; n &= n - 1) c++;
  return c;
};

/** Returns the number of solutions, capped at 2. Grids with conflicting givens have 0. */
function search(grid: Grid, shape: Shape, onSolution?: (vals: Int8Array) => void): 0 | 1 | 2 {
  const { size } = shape;
  const n = size * size;
  const full = (1 << size) - 1;
  const { rowOf, colOf, boxOf } = unitsFor(shape);
  const ROW = new Int32Array(n);
  const COL = new Int32Array(n);
  const BOX = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    ROW[i] = rowOf(i);
    COL[i] = colOf(i);
    BOX[i] = boxOf(i);
  }
  const vals = new Int8Array(n);
  const rows = new Int32Array(size);
  const cols = new Int32Array(size);
  const boxes = new Int32Array(size);
  if (grid.length !== n) return 0;
  for (let i = 0; i < n; i++) {
    const d = grid[i];
    if (d === null || d === undefined) continue;
    if (d < 1 || d > size) return 0;
    const bit = 1 << (d - 1);
    if (rows[ROW[i]!]! & bit || cols[COL[i]!]! & bit || boxes[BOX[i]!]! & bit) return 0;
    rows[ROW[i]!]! |= bit;
    cols[COL[i]!]! |= bit;
    boxes[BOX[i]!]! |= bit;
    vals[i] = d;
  }
  let count = 0;
  const rec = (): boolean => {
    // Pick the empty cell with the fewest candidates.
    let best = -1;
    let bestMask = 0;
    let bestN = size + 1;
    for (let i = 0; i < n; i++) {
      if (vals[i]) continue;
      const mask = ~(rows[ROW[i]!]! | cols[COL[i]!]! | boxes[BOX[i]!]!) & full;
      const c = popcount(mask);
      if (c < bestN) {
        best = i;
        bestMask = mask;
        bestN = c;
        if (c <= 1) break;
      }
    }
    if (best === -1) {
      count++;
      onSolution?.(vals);
      return count >= 2;
    }
    const r = ROW[best]!;
    const c = COL[best]!;
    const b = BOX[best]!;
    for (let d = 1; d <= size; d++) {
      const bit = 1 << (d - 1);
      if (!(bestMask & bit)) continue;
      vals[best] = d;
      rows[r]! |= bit;
      cols[c]! |= bit;
      boxes[b]! |= bit;
      const stop = rec();
      rows[r]! &= ~bit;
      cols[c]! &= ~bit;
      boxes[b]! &= ~bit;
      vals[best] = 0;
      if (stop) return true;
    }
    return false;
  };
  rec();
  return count as 0 | 1 | 2;
}

export function countSolutions(grid: Grid, shape: Shape = DEFAULT_SHAPE): 0 | 1 | 2 {
  return search(grid, shape);
}

export function solve(grid: Grid, shape: Shape = DEFAULT_SHAPE): SolvedGrid | null {
  let found: Digit[] | null = null;
  const n = search(grid, shape, (vals) => {
    found = Array.from(vals) as Digit[];
  });
  return n === 1 ? (found as unknown as SolvedGrid) : null;
}
