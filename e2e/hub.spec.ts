import { expect, test, type Page } from "@playwright/test";

const fixture = Array.from({ length: 6 }, (_, i) => ({
  id: `game${i}`,
  name: `Game ${i}`,
  path: `/games/game${i}/`,
  icon: `/games/game${i}/icon.png`,
  description: "fixture",
}));

async function openHub(page: Page) {
  await page.route("**/games/games.json", (r) => r.fulfill({ json: fixture }));
  await page.goto("/games/");
  await expect(page.locator("a.tile")).toHaveCount(fixture.length);
}

async function columns(page: Page) {
  return page.evaluate(
    () => getComputedStyle(document.getElementById("games")!).gridTemplateColumns.split(" ").length,
  );
}

for (const [w, h] of [
  [375, 667],
  [390, 844],
] as const) {
  test(`AC13 mobile ${w}x${h}: two columns, no horizontal overflow, tiles >= 44pt`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await openHub(page);
    expect(await columns(page)).toBe(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    for (const tile of await page.locator("a.tile").all()) {
      const box = (await tile.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  });
}

test("AC13 desktop shows more columns", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openHub(page);
  expect(await columns(page)).toBeGreaterThan(2);
});

test.describe("sudoku hub tile (real catalog)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("AC1 sudoku tile shows only the icon and the title", async ({ page }) => {
    await page.goto("/games/");
    const tile = page.locator('a.tile[data-game-id="sudoku"]');
    await expect(tile).toHaveCount(1);
    await expect(tile).toHaveText("Sudoku");
    await expect(tile.locator("img.tile-icon")).toHaveCount(1);
    await expect(tile.locator("*")).toHaveCount(2);
  });

  test("AC2 tile opens /games/sudoku/ by click and by keyboard Enter", async ({ page }) => {
    await page.goto("/games/");
    const tile = page.locator('a.tile[data-game-id="sudoku"]');
    await expect(tile).toHaveAttribute("href", "/games/sudoku/");
    await tile.focus();
    await expect(tile).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/games\/sudoku\/$/);
    await page.goto("/games/");
    await tile.click();
    await expect(page).toHaveURL(/\/games\/sudoku\/$/);
  });

  test("AC4 hub renders from the service worker cache offline", async ({ page, context }) => {
    await page.goto("/games/");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect(page.locator("#offline-status")).toHaveText("Ready for offline use");
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    await context.setOffline(true);
    await page.goto("/games/");
    await expect(page.locator('a.tile[data-game-id="sudoku"]')).toHaveText("Sudoku");
  });

  test("AC5 iPhone 14 width: tile fits, no horizontal overflow", async ({ page }) => {
    await page.goto("/games/");
    const box = (await page.locator('a.tile[data-game-id="sudoku"]').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
