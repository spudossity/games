// Entry for the AC35 timing page. Bundled by e2e/sudoku.spec.ts with the same minified production
// build settings as the app, so it times the production solver. It is not part of the app.
import { solve } from "../games/sudoku/src/search";
import { gridFromGivens, parseGivenString } from "../games/sudoku/src/types";

declare global {
  interface Window {
    solveTimes: (givens: string[]) => number[];
  }
}

window.solveTimes = (givens) =>
  givens.map((s) => {
    const grid = gridFromGivens(parseGivenString(s)!);
    const t0 = performance.now();
    const solved = solve(grid);
    const t1 = performance.now();
    return solved === null ? -1 : t1 - t0;
  });
