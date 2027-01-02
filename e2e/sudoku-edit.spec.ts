import { expect, test, type Page } from "@playwright/test";
import bank from "../games/sudoku/src/puzzles.json" with { type: "json" };
import { solve } from "../games/sudoku/src/search";
import { gridFromGivens, parseGivenString } from "../games/sudoku/src/types";

const puzzles = bank as { id: string; level: string; givens: string }[];

// Issue #51: any entered cell can be changed in place, without undo.
const GAMES = [
  { name: "9x9", id: "B-0001", size: 9 },
  { name: "6x6", id: "S-0001", size: 6 },
  { name: "4x4", id: "T-0001", size: 4 },
] as const;

const cell = (page: Page, i: number) => page.locator(`.cell[data-i="${i}"]`);
const val = (page: Page, i: number) => cell(page, i).locator(".val");
const padDigit = (page: Page, d: string) => page.locator(`.pad .digit[data-digit="${d}"]`);

async function open(page: Page, id: string, size: number): Promise<[number, number, number]> {
  await page.goto(`/games/sudoku/#/play/${id}`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator(".cell")).toHaveCount(size * size);
  const empties = await page
    .locator(".cell:not(.given)")
    .evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset["i"])));
  return [empties[0]!, empties[1]!, empties[2]!];
}

/** A digit 1..size that differs from `not`. */
const newDigit = (not: string, size: number) => String((Number(not) % size) + 1);

async function fill(page: Page, cells: readonly number[]) {
  const digits = ["1", "2", "3"];
  for (const [k, i] of cells.entries()) {
    await cell(page, i).click();
    await padDigit(page, digits[k]!).click();
  }
}

for (const g of GAMES) {
  test.describe(`edit in place ${g.name}`, () => {
    test(`S1 ${g.name}: tap A again, change it with the pad and the keyboard; B and C keep their digits`, async ({ page }) => {
      const [a, b, c] = await open(page, g.id, g.size);
      await fill(page, [a, b, c]);
      await cell(page, a).click();
      const d1 = newDigit((await val(page, a).textContent())!, g.size);
      await padDigit(page, d1).click();
      await expect(val(page, a)).toHaveText(d1);
      const d2 = newDigit(d1, g.size);
      await page.keyboard.press(d2);
      await expect(val(page, a)).toHaveText(d2);
      await expect(val(page, b)).toHaveText("2");
      await expect(val(page, c)).toHaveText("3");
    });

    test(`S1 ${g.name}: reach A again with arrow keys and change it`, async ({ page }) => {
      const [a, b, c] = await open(page, g.id, g.size);
      await fill(page, [a, b, c]);
      // C is selected; walk the selection back to A.
      const dr = Math.floor(a / g.size) - Math.floor(c / g.size);
      const dc = (a % g.size) - (c % g.size);
      for (let k = 0; k < Math.abs(dr); k++) await page.keyboard.press(dr < 0 ? "ArrowUp" : "ArrowDown");
      for (let k = 0; k < Math.abs(dc); k++) await page.keyboard.press(dc < 0 ? "ArrowLeft" : "ArrowRight");
      await expect(cell(page, a)).toHaveClass(/selected/);
      const d = newDigit((await val(page, a).textContent())!, g.size);
      await page.keyboard.press(d);
      await expect(val(page, a)).toHaveText(d);
      await expect(val(page, b)).toHaveText("2");
      await expect(val(page, c)).toHaveText("3");
    });

    test(`S3 ${g.name}: in Notes mode a digit replaces a filled cell, and Erase clears it`, async ({ page }) => {
      const [a] = await open(page, g.id, g.size);
      await cell(page, a).click();
      await padDigit(page, "1").click();
      await page.locator("#notes").click();
      await padDigit(page, "2").click();
      await expect(val(page, a)).toHaveText("2");
      await page.keyboard.press("3");
      await expect(val(page, a)).toHaveText("3");
      await page.locator("#erase").click();
      await expect(val(page, a)).toHaveText("");
    });
  });
}

test("S2 a cell filled by a Hint can be changed", async ({ page }) => {
  await open(page, "B-0001", 9);
  const filledIndex = () =>
    page.locator(".cell:not(.given)").evaluateAll((els) => {
      const e = els.find((x) => (x.querySelector(".val")?.textContent ?? "") !== "");
      return e ? Number((e as HTMLElement).dataset["i"]) : -1;
    });
  for (let n = 0; n < 40 && (await filledIndex()) < 0; n++) {
    await page.locator("#hint").click();
    await page.locator("#apply-hint").click();
  }
  const i = await filledIndex();
  expect(i).toBeGreaterThanOrEqual(0);
  const old = (await val(page, i).textContent())!;
  await cell(page, i).click();
  const d = newDigit(old, 9);
  await padDigit(page, d).click();
  await expect(val(page, i)).toHaveText(d);
});

test("S4 givens cannot be changed", async ({ page }) => {
  await open(page, "B-0001", 9);
  const g = page.locator(".cell.given").first();
  const before = (await g.locator(".val").textContent())!;
  await g.click();
  await padDigit(page, newDigit(before, 9)).click();
  await page.keyboard.press(newDigit(before, 9));
  await page.locator("#erase").click();
  await expect(g.locator(".val")).toHaveText(before);
});

test("S5 undo reverts only the change to A, redo reapplies it", async ({ page }) => {
  const [a, b, c] = await open(page, "B-0001", 9);
  await fill(page, [a, b, c]);
  await cell(page, a).click();
  await padDigit(page, "7").click();
  await page.locator("#undo").click();
  await expect(val(page, a)).toHaveText("1");
  await expect(val(page, b)).toHaveText("2");
  await expect(val(page, c)).toHaveText("3");
  await page.locator("#redo").click();
  await expect(val(page, a)).toHaveText("7");
});

test("S6 the change persists across reload and conflicts update at once", async ({ page }) => {
  const [a] = await open(page, "B-0001", 9);
  const row = Math.floor(a / 9);
  const peer = (
    await page
      .locator(".cell:not(.given)")
      .evaluateAll((els, r) => els.map((e) => Number((e as HTMLElement).dataset["i"])).filter((i) => Math.floor(i / 9) === r), row)
  ).find((i) => i !== a)!;
  // Solution digits never clash with givens, so only the forced clash shows as a conflict.
  const p = puzzles.find((x) => x.id === "B-0001")!;
  const solution = solve(gridFromGivens(parseGivenString(p.givens)!))!;
  const good = String(solution[a]);
  const clash = String(solution[peer]);
  await cell(page, peer).click();
  await padDigit(page, clash).click();
  await cell(page, a).click();
  await padDigit(page, good).click();
  await expect(cell(page, a)).not.toHaveClass(/conflict/);
  await padDigit(page, clash).click(); // overwrite A into a conflict with the peer
  await expect(cell(page, a)).toHaveClass(/conflict/);
  await expect(cell(page, peer)).toHaveClass(/conflict/);
  await padDigit(page, good).click(); // overwrite again: the conflict clears
  await expect(cell(page, a)).not.toHaveClass(/conflict/);
  await expect(cell(page, peer)).not.toHaveClass(/conflict/);
  await page.reload();
  await expect(val(page, a)).toHaveText(good);
  await expect(val(page, peer)).toHaveText(clash);
});

test("S7 entered cells look different from givens", async ({ page }) => {
  const [a] = await open(page, "B-0001", 9);
  await cell(page, a).click();
  await padDigit(page, "4").click();
  const style = (l: ReturnType<typeof cell>) =>
    l.evaluate((e) => ({ color: getComputedStyle(e).color, weight: getComputedStyle(e).fontWeight }));
  expect(await style(cell(page, a))).not.toEqual(await style(page.locator(".cell.given").first()));
});
