import { devices, expect, test, type Page } from "@playwright/test";
import bank from "../games/sudoku/src/puzzles.json" with { type: "json" };
import { solve } from "../games/sudoku/src/search";
import { SHAPES, gridFromGivens, parseGivenString, type Level } from "../games/sudoku/src/types";

const puzzles = bank as { id: string; level: Level; givens: string }[];
const ORDER = ["Tiny 4×4", "Small 6×6", "Beginner", "Easy", "Medium", "Hard", "Expert"];
const SMALL = [
  { id: "T-0001", level: "tiny", size: 4 },
  { id: "S-0001", level: "small", size: 6 },
] as const;

const play = (id: string) => `/games/sudoku/#/play/${id}`;

async function openGame(page: Page, id: string, size: number) {
  await page.goto(play(id));
  await expect(page.locator("#game-id")).toHaveText(`Game ${id}`);
  await expect(page.locator(".cell")).toHaveCount(size * size);
}

/** Solves the open puzzle by tapping the cell and then the on-screen pad digit. */
async function solveWithPad(page: Page, id: string) {
  const p = puzzles.find((x) => x.id === id)!;
  const shape = SHAPES[p.level];
  const solution = solve(gridFromGivens(parseGivenString(p.givens, shape)!), shape)!;
  for (let i = 0; i < p.givens.length; i++) {
    if (p.givens[i] !== "0") continue;
    await page.locator(`.cell[data-i="${i}"]`).click();
    await page.locator(`.pad .digit[data-digit="${solution[i]}"]`).click();
  }
}

test("AC3 picker order with solved counts, and offline play by small-grid id", async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto("/games/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(page.locator("#offline-status")).toHaveText("Ready for offline use");
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  await context.setOffline(true);
  await page.goto("/games/sudoku/");
  await expect(page.locator(".level .level-name")).toHaveText(ORDER);
  await expect(page.locator(".level .level-count")).toHaveText(ORDER.map(() => /^\d+ \/ \d+$/));
  await expect(page.locator(".level")).toHaveCount(7);

  for (const s of SMALL) {
    await page.goto("/games/sudoku/");
    await page.locator("#play-id").fill(s.id.toLowerCase());
    await page.getByRole("button", { name: "Go" }).click();
    await expect(page.locator("#game-id")).toHaveText(`Game ${s.id}`);
    await expect(page.locator(".cell")).toHaveCount(s.size * s.size);
    await expect(page.locator(".pad .digit")).toHaveCount(s.size);
  }
  await page.goto("/games/sudoku/");
  await page.locator("#play-id").fill("T-0501");
  await page.locator("#play-id").press("Enter");
  await expect(page.locator("#id-error")).toContainText("T, S, B, E, M, H or X");
});

test.describe("AC54 small-grid layout at 375pt", () => {
  test.use({ viewport: { width: 375, height: 667 } });
  for (const s of SMALL) {
    test(`AC54 small-grid layout at 375pt: ${s.id}`, async ({ page }) => {
      await openGame(page, s.id, s.size);
      const fit = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        sh: document.documentElement.scrollHeight,
        iw: window.innerWidth,
        ih: window.innerHeight,
      }));
      expect(fit.sw).toBeLessThanOrEqual(fit.iw);
      expect(fit.sh).toBeLessThanOrEqual(fit.ih);
      const board = (await page.locator("#board").boundingBox())!;
      expect(board.x).toBeGreaterThanOrEqual(0);
      expect(board.x + board.width).toBeLessThanOrEqual(375);
      expect(board.y + board.height).toBeLessThanOrEqual(667);
      for (const c of await page.locator(".cell").all()) {
        const b = (await c.boundingBox())!;
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
      }
      for (const btn of await page.locator(".app .btn").all()) {
        const b = (await btn.boundingBox())!;
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.x + b.width).toBeLessThanOrEqual(375);
        expect(b.y + b.height).toBeLessThanOrEqual(667);
      }
    });
  }
});

// Play one Tiny and one Small puzzle to solved on iPhone 14 and on desktop.
const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 14"];
const TARGETS = [
  { name: "iPhone 14", use: iphone },
  { name: "desktop 1280x800", use: { viewport: { width: 1280, height: 800 } } },
] as const;

for (const t of TARGETS) {
  test.describe(`play to solved on ${t.name}`, () => {
    test.use(t.use);
    for (const s of SMALL) {
      test(`${s.id} solves and is counted`, async ({ page }) => {
        await page.goto("/games/sudoku/");
        await page.evaluate(() => localStorage.clear());
        await openGame(page, s.id, s.size);
        await solveWithPad(page, s.id);
        await expect(page.locator(".sheet")).toContainText(`Solved ${s.id}!`);
        const progress = await page.evaluate(() => JSON.parse(localStorage.getItem("sudoku:progress")!));
        expect(progress.schemaVersion).toBe(1);
        expect(progress.solved[s.id].solveCount).toBe(1);
        await page.goto("/games/sudoku/");
        await page.locator(`.level[data-level="${s.level}"]`).click();
        await expect(page.locator(`.pick[data-id="${s.id}"] .check`)).toHaveText("✓");
        await expect(page.locator(`.level[data-level="${s.level}"] .level-count`)).toHaveText(
          `1 / ${s.level === "tiny" ? 500 : 1000}`,
        );
      });
    }
  });
}
