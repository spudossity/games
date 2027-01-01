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
