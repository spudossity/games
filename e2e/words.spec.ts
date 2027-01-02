import { chromium, expect, test, webkit, type APIRequestContext, type BrowserType, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { score } from "../games/words/src/game";
import type { Word } from "../games/words/src/types";

// Runs against e2e/serve.ts releases w1 and w2: builds of the real Words game with versions 1.0.0 and 2.0.0.
const B = "http://localhost:4174";
test.use({ baseURL: B });
test.setTimeout(90_000);

const src = path.resolve(import.meta.dirname, "..", "games", "words", "src");
const ANSWERS = (JSON.parse(readFileSync(path.join(src, "answers.json"), "utf8")) as { id: string; word: string }[]).map(
  (a) => a.word,
);
const GUESSES = JSON.parse(readFileSync(path.join(src, "guesses.json"), "utf8")) as string[];
const answerOf = (id: string): string => ANSWERS[Number(id.slice(2)) - 1]!;
/** `n` valid guesses that are not the answer, starting at `skip`; different `skip` values give distinct sets. */
const wrongs = (id: string, n: number, skip = 0): string[] => GUESSES.filter((g) => g !== answerOf(id)).slice(skip, skip + n);

const W1 = "W-0001";
const RGB = {
  correct: "rgb(35, 122, 54)",
  present: "rgb(242, 204, 61)",
  absent: "rgb(95, 99, 104)",
  cbCorrect: "rgb(255, 159, 28)",
  cbPresent: "rgb(86, 180, 233)",
  cbAbsent: "rgb(51, 51, 51)",
};

async function setRelease(request: APIRequestContext, release: string) {
  await request.get(`${B}/__set?release=${release}`);
  await request.get(`${B}/__log?clear`);
}
test.beforeEach(async ({ request }) => setRelease(request, "w1"));

async function guess(page: Page, word: string) {
  await page.keyboard.type(word);
  await page.keyboard.press("Enter");
}
const open = async (page: Page, id: string) => {
  await page.goto(`/games/words/#/play/${id}`);
  await expect(page.locator("#word-id")).toHaveText(id);
};
/** Finishes the board on screen: `wrong` valid guesses, then the answer. */
async function win(page: Page, id: string, wrong = 0, skip = 0) {
  for (const g of wrongs(id, wrong, skip)) await guess(page, g);
  await guess(page, answerOf(id));
  await expect(page.locator("#result-title")).toHaveText(`Solved in ${wrong + 1}`);
}
async function lose(page: Page, id: string, skip = 0) {
  for (const g of wrongs(id, 6, skip)) await guess(page, g);
  await expect(page.locator("#result-title")).toHaveText("Out of guesses");
}
const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
const progress = async (page: Page) => JSON.parse((await stored(page, "words:progress")) ?? "null");
const gameKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("words:game:")));
const rowText = (page: Page, row: number) =>
  page.locator("#grid .row").nth(row).locator(".tile").evaluateAll((ts) => ts.map((t) => t.firstChild?.textContent ?? "").join(""));
async function label(page: Page, index: number, text: string) {
  await page.locator(".who").nth(index).locator("input").fill(text);
  await page.locator(".who").nth(index).getByRole("button", { name: "Save" }).click();
  await expect(page.locator("#status")).toHaveText("Saved.");
}

/** Online first visit of the hub: wait for the worker to control the page and report offline readiness. */
async function firstVisit(page: Page) {
  await page.goto("/games/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(page.locator("#offline-status")).toHaveText("Ready for offline use");
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}
async function check(page: Page) {
  await page.waitForTimeout(3100);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
}
async function acceptUpdate(page: Page) {
  const loaded = page.waitForEvent("load");
  await page.locator("#update-prompt").click();
  await loaded;
}
/** Asserts the board is a replay that reveals nothing: no marks, no answer, history counts only. */
async function expectBlankReplay(page: Page, id: string, earlier: string[]) {
  await expect(page.locator("#result")).toHaveCount(0); // the board has replaced the result screen
  const html = (await page.evaluate(() => document.documentElement.outerHTML)).toLowerCase();
  for (const w of [answerOf(id), ...earlier]) expect(html).not.toContain(w);
  await expect(page.locator("#answer")).toHaveCount(0);
  await expect(page.locator("[data-mark]")).toHaveCount(0);
  expect(await page.locator("#grid .tile").evaluateAll((ts) => ts.map((t) => t.textContent).join(""))).toBe("");
  expect(await page.locator("#grid [aria-label], .key[data-mark]").count()).toBe(0);
}

test("W9 persistence across reload and app update", async ({ page, context, request }) => {
  await firstVisit(page);
  await open(page, W1);
  await page.locator("#colorblind").check();
  await win(page, W1, 1);
  await page.locator("#next").click();
  await expect(page.locator("#word-id")).not.toHaveText(W1);
  const id = (await page.locator("#word-id").textContent())!;
  const g = wrongs(id, 1)[0]!;
  await guess(page, g);
  const game = JSON.parse((await stored(page, `words:game:${id}`))!);
  expect(game).toMatchObject({ schemaVersion: 1, guesses: [g] });
  expect(Object.keys(game).sort()).toEqual(["guesses", "schemaVersion", "startedAt"]);

  await page.reload(); // same id and submitted guess after a reload
  await expect(page.locator("#word-id")).toHaveText(id);
  expect(await rowText(page, 0)).toBe(g.toUpperCase());

  const before = { progress: await stored(page, "words:progress"), game: await stored(page, `words:game:${id}`) };
  await setRelease(request, "w2");
  await check(page);
  await expect(page.locator("#update-prompt")).toHaveText("Update ready, tap to refresh");
  await acceptUpdate(page);
  await expect(page.locator("#version")).toHaveText("Version 2.0.0");
  const after = async () => ({ progress: await stored(page, "words:progress"), game: await stored(page, `words:game:${id}`) });
  expect(await after()).toEqual(before);
  expect(JSON.parse((await stored(page, "words:settings"))!)).toEqual({ schemaVersion: 1, colorblind: true });
  await expect(page.locator("#word-id")).toHaveText(id);
  expect(await rowText(page, 0)).toBe(g.toUpperCase());
  await expect(page.locator("#colorblind")).toBeChecked();

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#version")).toHaveText("Version 2.0.0");
  expect(await rowText(page, 0)).toBe(g.toUpperCase());
  expect(await after()).toEqual(before);
});

test("W10 hub entry and naming", async ({ page }) => {
  await page.goto("/games/");
  const tile = page.locator('a.tile[data-game-id="words"]');
  await expect(tile).toContainText("Words");
  await expect(tile).toHaveAttribute("href", "/games/words/");
  // Hub tiles show only the icon and the title (Lead decision; same pattern as AC1 in hub.spec.ts).
  await expect(tile).toHaveText("Words");
  await expect(tile.locator("img.tile-icon")).toHaveCount(1);
  await expect(tile.locator("*")).toHaveCount(2);
  await tile.click();
  await expect(page).toHaveURL(/\/games\/words\/$/);
  await expect(page.locator("#played-count")).toHaveText("0 played");
  await expect(page.locator("#version")).toHaveText("Version 1.0.0");
  const lic = page.locator('#footer a[href="/games/words/licenses.txt"]');
  await expect(lic).toBeVisible();
  expect((await page.request.get("/games/words/licenses.txt")).status()).toBe(200);
  await open(page, W1);
  await win(page, W1);
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys.filter((k) => /wordle/i.test(k))).toEqual([]);
  expect(await page.content()).not.toMatch(/wordle/i);
  await page.goto("/games/words/");
  await expect(page.locator("#played-count")).toHaveText("1 played");
  await page.goto("/games/");
  await expect(page.locator('a.tile[data-game-id="words"]')).toHaveText("Words");
  expect(await page.content()).not.toMatch(/wordle/i);
  expect(await page.url()).not.toMatch(/wordle/i);
});

test("W11 play by id and routing", async ({ page }) => {
  await open(page, W1);
  await expect(page.locator("#grid .tile")).toHaveCount(30);
  await expect(page.locator("#grid .row")).toHaveCount(6);
  await page.locator("#pbi-input").fill("w-0002");
  await page.locator("#pbi-input").press("Enter");
  await expect(page).toHaveURL(/\/games\/words\/#\/play\/W-0002$/);
  await expect(page.locator("#word-id")).toHaveText("W-0002");
  await page.keyboard.type("ab");
  await page.locator("#pbi-input").fill("W-9999");
  await page.locator("#pbi-input").press("Enter");
  await expect(page.locator("#pbi-error")).toBeVisible();
  await expect(page).toHaveURL(/#\/play\/W-0002$/);
  await expect(page.locator("#word-id")).toHaveText("W-0002");
  await page.locator("#pbi-input").evaluate((el) => (el as HTMLInputElement).blur());
  expect(await rowText(page, 0)).toBe("AB");
  // The id is visible on the result screen, after a win and after a loss.
  await page.goto(`/games/words/#/play/W-0003`);
  await win(page, "W-0003");
  await expect(page.locator("#word-id")).toHaveText("W-0003");
  await expect(page.locator("#result")).toContainText("W-0003");
  await page.goto(`/games/words/#/play/W-0004`);
  await lose(page, "W-0004");
  await expect(page.locator("#result")).toContainText("W-0004");
  // Invalid direct URL.
  await page.goto("/games/words/#/play/W-9999");
  await expect(page.locator("#route-error")).toBeVisible();
  await page.getByRole("link", { name: "Words home" }).click();
  await expect(page.locator("#play")).toBeVisible();
});

test("W12 on-screen and physical keyboard", async ({ page }) => {
  await open(page, W1);
  const [g1, g2] = wrongs(W1, 2);
  for (const l of g1!) await page.locator(`.key[data-key="${l}"]`).click();
  expect(await rowText(page, 0)).toBe(g1!.toUpperCase());
  await page.locator('.key[data-key="Backspace"]').click();
  expect(await rowText(page, 0)).toBe(g1!.slice(0, 4).toUpperCase());
  await page.locator(`.key[data-key="${g1![4]}"]`).click();
  await page.locator('.key[data-key="Enter"]').click();
  expect(await rowText(page, 0)).toBe(g1!.toUpperCase());
  await page.keyboard.type(g2!);
  await page.keyboard.press("Backspace");
  expect(await rowText(page, 1)).toBe(g2!.slice(0, 4).toUpperCase());
  await page.keyboard.type(g2![4]!);
  await page.keyboard.press("Enter");
  expect(await rowText(page, 1)).toBe(g2!.toUpperCase());
  // Best mark per letter: correct > present > absent.
  const rank = { absent: 0, present: 1, correct: 2 } as const;
  const best = new Map<string, keyof typeof rank>();
  for (const g of [g1!, g2!]) {
    score([...g] as unknown as Word, [...answerOf(W1)] as unknown as Word).forEach((m, i) => {
      const cur = best.get(g[i]!);
      if (cur === undefined || rank[m] > rank[cur]) best.set(g[i]!, m);
    });
  }
  for (const [l, m] of best) await expect(page.locator(`.key[data-key="${l}"]`)).toHaveAttribute("data-mark", m);
  await expect(page.locator(".key[data-mark]")).toHaveCount(best.size);
  // Play by ID input: keys affect only the input.
  await page.locator("#pbi-input").focus();
  await page.keyboard.type("zzq");
  await page.keyboard.press("Backspace");
  await expect(page.locator("#pbi-input")).toHaveValue("zz");
  await page.keyboard.press("Enter");
  await expect(page.locator("#pbi-error")).toBeVisible();
  expect(await rowText(page, 2)).toBe("");
  expect((JSON.parse((await stored(page, `words:game:${W1}`))!) as { guesses: string[] }).guesses).toEqual([g1, g2]);
  // Modifier shortcuts add no letters.
  await page.locator("#pbi-input").evaluate((el) => (el as HTMLInputElement).blur());
  for (const combo of ["Control+a", "Meta+a", "Alt+a", "Control+Enter"]) await page.keyboard.press(combo);
  expect(await rowText(page, 2)).toBe("");
});

test("W13 invalid guesses and results", async ({ page }) => {
  await open(page, W1);
  await page.keyboard.type("abc");
  await page.keyboard.press("Enter");
  await expect(page.locator("#status")).toHaveText("Enter five letters.");
  await expect(page.locator("#grid .row.shake")).toHaveCount(1);
  expect(await rowText(page, 0)).toBe("ABC");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("zzzzz");
  await page.keyboard.press("Enter");
  await expect(page.locator("#status")).toHaveText("Not in word list.");
  await expect(page.locator("#grid .row.shake")).toHaveCount(1);
  expect(await rowText(page, 1)).toBe("");
  expect(JSON.parse((await stored(page, `words:game:${W1}`))!).guesses).toEqual([]);
  for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace");
  await win(page, W1, 1);
  await expect(page.locator("#answer")).toContainText(answerOf(W1).toUpperCase());

  await open(page, "W-0002");
  await lose(page, "W-0002");
  await expect(page.locator("#answer")).toContainText(answerOf("W-0002").toUpperCase());
  await page.locator("#next").click();
  await expect(page.locator("#word-id")).not.toHaveText("W-0002");
  const next = (await page.locator("#word-id").textContent())!;
  expect(Object.keys((await progress(page)).played)).not.toContain(next);
});

test("W14 colors and colorblind mode", async ({ page }) => {
  await open(page, W1);
  const ans = answerOf(W1);
  const g = GUESSES.find((w) => {
    const m = score([...w] as unknown as Word, [...ans] as unknown as Word);
    return w !== ans && m.includes("correct") && m.includes("present") && m.includes("absent");
  })!;
  await guess(page, g);
  const marks = score([...g] as unknown as Word, [...ans] as unknown as Word);
  const bg = (sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor);
  const tiles = (m: string) => `#grid .row:first-child .tile[data-mark="${m}"]`;
  expect(await bg(tiles("correct"))).toBe(RGB.correct);
  expect(await bg(tiles("present"))).toBe(RGB.present);
  expect(await bg(tiles("absent"))).toBe(RGB.absent);
  expect(await bg(`.key[data-mark="correct"]`)).toBe(RGB.correct);
  await expect(page.locator(".sym").first()).toBeHidden();
  // Labels name the letter and the mark.
  const wording = { correct: "correct position", present: "present elsewhere", absent: "absent" };
  for (let i = 0; i < 5; i++) {
    const L = g[i]!.toUpperCase();
    await expect(page.locator("#grid .row:first-child .tile").nth(i)).toHaveAttribute("aria-label", `${L}, ${wording[marks[i]!]}`);
    await expect(page.locator(`.key[data-key="${g[i]}"]`)).toHaveAttribute("aria-label", new RegExp(`^${L}, `));
  }
  await page.locator("#colorblind").check();
  expect(await bg(tiles("correct"))).toBe(RGB.cbCorrect);
  expect(await bg(tiles("present"))).toBe(RGB.cbPresent);
  expect(await bg(tiles("absent"))).toBe(RGB.cbAbsent);
  expect(await bg(`.key[data-mark="correct"]`)).toBe(RGB.cbCorrect);
  await expect(page.locator(`${tiles("correct")} .sym`).first()).toHaveText("✓");
  await expect(page.locator(`${tiles("correct")} .sym`).first()).toBeVisible();
  await expect(page.locator(`${tiles("present")} .sym`).first()).toHaveText("•");
  await expect(page.locator(`${tiles("present")} .sym`).first()).toBeVisible();
  // New tiles use the same palette.
  await guess(page, wrongs(W1, 2)[1]!);
  const second = page.locator("#grid .row").nth(1).locator('.tile[data-mark]').first();
  const color = await second.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect([RGB.cbCorrect, RGB.cbPresent, RGB.cbAbsent]).toContain(color);
  expect(JSON.parse((await stored(page, "words:settings"))!)).toEqual({ schemaVersion: 1, colorblind: true });
  await page.reload();
  await expect(page.locator("#colorblind")).toBeChecked();
  expect(await bg(tiles("correct"))).toBe(RGB.cbCorrect);
});

async function layout(type: BrowserType, width: number, testInfo: { annotations: { type: string; description?: string }[] }) {
  let browser;
  try {
    browser = await type.launch();
  } catch (err) {
    // A missing browser is skipped locally; CI installs both and must run them.
    if (!/Executable doesn't exist/.test(String(err))) throw err;
    testInfo.annotations.push({ type: "skipped", description: `${type.name()} is not installed` });
    return;
  }
  const page = await browser.newPage({ viewport: { width, height: 800 }, baseURL: B });
  try {
    await open(page, W1);
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await guess(page, wrongs(W1, 1)[0]!);
    expect(await noOverflow()).toBe(true);
    // Bounding rects include transforms, so measure only once the flip reveal has settled.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    const tiles = await page.locator("#grid .tile").evaluateAll((ts) =>
      ts.map((t) => {
        const r = t.getBoundingClientRect();
        return [r.width, r.height];
      }),
    );
    const expected = Math.min(72, (width - 16 - 20) / 5);
    for (const [w, h] of tiles) {
      expect(Math.abs(w! - h!)).toBeLessThan(0.5);
      expect(Math.abs(w! - expected)).toBeLessThan(0.6);
    }
    const keys = await page.locator(".key").evaluateAll((ks) =>
      ks.map((k) => {
        const r = k.getBoundingClientRect();
        return { w: r.width, h: r.height, top: r.top };
      }),
    );
    expect(keys).toHaveLength(28);
    for (const k of keys) expect(k.h).toBeGreaterThanOrEqual(44);
    const topRow = keys.slice(0, 10);
    expect(topRow.every((k) => k.top === topRow[0]!.top)).toBe(true);
    if (width === 320) for (const k of topRow) expect(k.w).toBeGreaterThanOrEqual(26.5);
    if (width === 375) for (const k of topRow) expect(k.w).toBeGreaterThanOrEqual(32);
    if (width === 375) for (const k of topRow) expect(k.w).toBeLessThan(44);
    await guess(page, answerOf(W1));
    await expect(page.locator("#result")).toBeVisible();
    expect(await noOverflow()).toBe(true);
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
    const css = await page.evaluate(async () => {
      const href = (document.querySelector('link[rel="stylesheet"]') as HTMLLinkElement).href;
      return (await fetch(href)).text();
    });
    for (const side of ["top", "right", "bottom", "left"]) expect(css).toContain(`env(safe-area-inset-${side}`);
  } finally {
    await browser.close();
  }
}
for (const [name, type] of [["Chromium", chromium], ["WebKit", webkit]] as const) {
  for (const width of [320, 375, 430]) {
    test(`W15 mobile layout and safe areas (${name} ${width}px)`, async ({}, testInfo) => {
      await layout(type, width, testInfo);
    });
  }
}

test("W16 reduced motion", async ({ page }) => {
  const anim = (sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).animationName);
  await open(page, W1);
  await guess(page, wrongs(W1, 1)[0]!);
  expect(await anim("#grid .row:first-child .tile")).toBe("flip");
  await guess(page, "zzzzz");
  expect(await anim("#grid .row.shake")).toBe("shake");

  const reduced = await page.context().newPage();
  await reduced.emulateMedia({ reducedMotion: "reduce" });
  await open(reduced, W1);
  await reduced.evaluate(() => localStorage.clear());
  await reduced.reload();
  await expect(reduced.locator("#word-id")).toHaveText(W1);
  await guess(reduced, wrongs(W1, 1)[0]!);
  await expect(reduced.locator("#grid .row:first-child .tile[data-mark]")).toHaveCount(5);
  const tile = reduced.locator("#grid .row:first-child .tile").first();
  expect(await tile.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  expect(await tile.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
  await guess(reduced, "zzzzz");
  await expect(reduced.locator("#status")).toHaveText("Not in word list.");
  expect(await reduced.locator("#grid .row.shake").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
});

test("W18 fully offline after first install", async ({ page, context }) => {
  await firstVisit(page);
  const failed: string[] = [];
  page.on("requestfailed", (r) => failed.push(r.url()));
  await context.setOffline(true);
  await page.locator('a.tile[data-game-id="words"]').click();
  await expect(page.locator("#play")).toBeVisible();
  await page.locator("#play").click();
  const first = (await page.locator("#word-id").textContent())!;
  await win(page, first, 1);
  await page.locator("#pbi-input").fill("W-0007");
  await page.locator("#pbi-input").press("Enter");
  await expect(page.locator("#word-id")).toHaveText("W-0007");
  await win(page, "W-0007");
  await page.getByRole("link", { name: "Words", exact: true }).click();
  await expect(page.locator("#stats")).toContainText("Played: 2");
  await page.goto(`/games/words/#/play/${W1}`);
  await page.reload();
  await expect(page.locator("#word-id")).toHaveText(W1);
  await expect(page.locator("#grid .tile")).toHaveCount(30);
  expect(failed).toEqual([]);
});

test("W19 CSP and no runtime network", async ({ page }) => {
  await page.goto("/games/words/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const html = await (await page.request.get("/games/words/")).text();
  expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/);
  expect(html).not.toMatch(/\son[a-z]+=|style=|<style/);
  await page.addInitScript(() => {
    (window as unknown as { csp: string[] }).csp = [];
    document.addEventListener("securitypolicyviolation", (e) =>
      (window as unknown as { csp: string[] }).csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  await page.goto(`/games/words/#/play/${W1}`);
  await page.reload();
  await expect(page.locator("#word-id")).toHaveText(W1);
  await page.waitForLoadState("networkidle");
  const lists = urls.filter((u) => /\/games\/words\/assets\/(answers|guesses)-[^/]+\.json$/.test(u));
  expect(lists.filter((u) => u.includes("answers-"))).toHaveLength(1);
  expect(lists.filter((u) => u.includes("guesses-"))).toHaveLength(1);
  const settled = urls.length;
  await guess(page, wrongs(W1, 1)[0]!);
  await guess(page, "zzzzz");
  await page.keyboard.press("Backspace");
  await guess(page, answerOf(W1));
  await page.getByRole("link", { name: "Words", exact: true }).click();
  await expect(page.locator("#stats")).toBeVisible();
  expect(urls.length).toBe(settled);
  expect(urls.filter((u) => new URL(u).origin !== B)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { csp: string[] }).csp)).toEqual([]);
  expect(errors.filter((e) => /Content Security Policy|CSP/i.test(e))).toEqual([]);
});

test("W21 play again and play by id", async ({ page }) => {
  await open(page, W1);
  await win(page, W1, 1);
  await page.locator("#again").click();
  await expectBlankReplay(page, W1, []);
  await expect(page.locator("#grid .tile")).toHaveCount(30);
  await win(page, W1);
  await page.locator("#pbi-input").fill(W1);
  await page.locator("#pbi-input").press("Enter");
  await expect(page.locator("#grid")).toBeVisible();
  await expect(page.locator("[data-mark]")).toHaveCount(0);
  expect(await rowText(page, 0)).toBe("");
  const g = wrongs(W1, 1)[0]!;
  await guess(page, g);
  await page.getByRole("link", { name: "Words", exact: true }).click();
  await expect(page.locator("#play")).toBeVisible();
  await page.locator("#pbi-input").fill(W1);
  await page.locator("#pbi-input").press("Enter");
  await expect(page.locator("#grid")).toBeVisible();
  expect(await rowText(page, 0)).toBe(g.toUpperCase());
  expect(await gameKeys(page)).toEqual([`words:game:${W1}`]);
});

test("W24 attempt history and labels", async ({ page }) => {
  await open(page, W1);
  await win(page, W1, 3);
  await label(page, 0, "Dad");
  await page.locator("#again").click();
  await lose(page, W1);
  await label(page, 1, "Cam");
  await expect(page.locator("#history")).toHaveText("#1 Dad 4, #2 Cam X");
  await page.locator("#again").click();
  await expect(page.locator("#history")).toHaveText("#1 Dad 4, #2 Cam X");
  await win(page, W1);
  await label(page, 0, "Mum");
  await expect(page.locator("#history")).toHaveText("#1 Mum 4, #2 Cam X, #3 1");
  await page.reload();
  await expect(page.locator("#history")).toHaveText("#1 Mum 4, #2 Cam X, #3 1");
  await open(page, W1);
  await expect(page.locator("#history")).toHaveText("#1 Mum 4, #2 Cam X, #3 1");
  await expect(page.locator("#again")).toBeVisible();
  await expect(page.locator("#grid")).toHaveCount(0); // reloading a finished word does not start a replay
  expect(await gameKeys(page)).toEqual([]);
});

test("W25 replay hides previous attempts", async ({ page }) => {
  await open(page, W1);
  const first = wrongs(W1, 2, 0);
  const second = wrongs(W1, 6, 10);
  await win(page, W1, 2, 0);
  await page.locator("#again").click();
  await lose(page, W1, 10);
  const earlier = [...first, ...second];

  // Replay started with Play again.
  await page.locator("#again").click();
  await expectBlankReplay(page, W1, earlier);
  await expect(page.locator("#history")).toHaveText("#1 3, #2 X");
  await page.reload();
  await expect(page.locator("#word-id")).toHaveText(W1);
  await expectBlankReplay(page, W1, earlier);
  await expect(page.locator("#history")).toHaveText("#1 3, #2 X");
  await win(page, W1);
  await expect(page.locator("#answer")).toContainText(answerOf(W1).toUpperCase());

  // Replay started with Play by ID.
  await page.getByRole("link", { name: "Words", exact: true }).click();
  await page.locator("#pbi-input").fill(W1);
  await page.locator("#pbi-input").press("Enter");
  await expectBlankReplay(page, W1, earlier);
  await expect(page.locator("#history")).toHaveText("#1 3, #2 X, #3 1");
  await page.reload();
  await expectBlankReplay(page, W1, earlier);
  await guess(page, wrongs(W1, 1, 30)[0]!);
  await expect(page.locator("#answer")).toHaveCount(0);
  await expect(page.locator('.key[data-mark]').first()).toBeVisible();
  await lose(page, W1, 30);
  await expect(page.locator("#answer")).toContainText(answerOf(W1).toUpperCase());
});

test("W26 render attempt labels as text", async ({ page }) => {
  await open(page, W1);
  await win(page, W1);
  await label(page, 0, "   <b>Cam</b>XYZ   ");
  await expect(page.locator("#history")).toHaveText("#1 <b>Cam</b>XY 1");
  await expect(page.locator("#history b")).toHaveCount(0);
  await expect(page.locator(".who input").first()).toHaveValue("<b>Cam</b>XY");
  expect((await progress(page)).played[W1].attempts[0].label).toBe("<b>Cam</b>XY");
  await page.locator(".who input").first().focus();
  await page.keyboard.type("qwert");
  await label(page, 0, "");
  expect(Object.keys((await progress(page)).played[W1].attempts[0])).not.toContain("label");
  await page.locator("#again").click(); // letters typed in the label never reach the board
  expect(await rowText(page, 0)).toBe("");
});

test("W28 in-progress replay survives reload and offline", async ({ page, context }) => {
  await firstVisit(page);
  await open(page, W1);
  await win(page, W1, 1);
  await page.locator("#again").click();
  const [g1, g2] = wrongs(W1, 2, 40);
  await guess(page, g1!);
  const started = JSON.parse((await stored(page, `words:game:${W1}`))!).startedAt;
  await page.reload();
  expect(await rowText(page, 0)).toBe(g1!.toUpperCase());
  expect(JSON.parse((await stored(page, `words:game:${W1}`))!).startedAt).toBe(started);
  await context.setOffline(true);
  await guess(page, g2!);
  await page.reload();
  await expect(page.locator("#word-id")).toHaveText(W1);
  expect(await rowText(page, 0)).toBe(g1!.toUpperCase());
  expect(await rowText(page, 1)).toBe(g2!.toUpperCase());
  expect(await rowText(page, 2)).toBe("");
  await expect(page.locator("#answer")).toHaveCount(0);
  await expect(page.locator("#history")).toHaveText("#1 2");
  expect(JSON.parse((await stored(page, `words:game:${W1}`))!).startedAt).toBe(started);
  await guess(page, answerOf(W1));
  await expect(page.locator("#result-title")).toHaveText("Solved in 3");
  const attempts = (await progress(page)).played[W1].attempts;
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toMatchObject({ result: "won", guesses: 3, startedAt: started });
  expect(await gameKeys(page)).toEqual([]);
});

test("W29 progress survives app update", async ({ page, context, request }) => {
  await firstVisit(page);
  await open(page, W1);
  await win(page, W1, 3);
  await label(page, 0, "Dad");
  await page.locator("#again").click();
  await win(page, W1, 1, 5);
  await label(page, 1, "Cam");
  await page.locator("#again").click();
  const g = wrongs(W1, 1, 50)[0]!;
  await guess(page, g);
  const snap = async () => ({
    progress: await stored(page, "words:progress"),
    game: await stored(page, `words:game:${W1}`),
  });
  const before = await snap();
  await page.getByRole("link", { name: "Words", exact: true }).click();
  const statsBefore = await page.locator("#stats").textContent();

  await setRelease(request, "w2");
  await check(page);
  await acceptUpdate(page);
  await expect(page.locator("#version")).toHaveText("Version 2.0.0");
  const verify = async () => {
    expect(await snap()).toEqual(before);
    const p = await progress(page);
    expect(p.schemaVersion).toBe(1);
    expect(p.played[W1].attempts.map((a: { label?: string }) => a.label)).toEqual(["Dad", "Cam"]);
    await page.goto("/games/words/#/");
    await expect(page.locator("#stats")).toHaveText(statsBefore!);
    await page.goto(`/games/words/#/play/${W1}`);
    await page.reload();
    await expect(page.locator("#word-id")).toHaveText(W1);
    expect(await rowText(page, 0)).toBe(g.toUpperCase());
    expect(JSON.parse((await stored(page, `words:game:${W1}`))!).startedAt).toBe(JSON.parse(before.game!).startedAt);
  };
  await verify();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#version")).toHaveText("Version 2.0.0");
  await verify();
});

// K1-K3: the keyboard stays in view, the page does not scroll, and the 30 tiles stay square and visible.
const VIEWPORTS = [
  { name: "390x664", width: 390, height: 664, min: 0 },
  { name: "320x568", width: 320, height: 568, min: 28 },
  { name: "375x667", width: 375, height: 667, min: 0 },
  { name: "430x932", width: 430, height: 932, min: 0 },
  { name: "1280x800", width: 1280, height: 800, min: 0 },
];
for (const [name, type] of [["Chromium", chromium], ["WebKit", webkit]] as const) {
  for (const vp of VIEWPORTS) {
    for (const banner of [false, true]) {
      test(`W30 keyboard and board fit the viewport (${name} ${vp.name}${banner ? " with update banner" : ""})`, async ({}, testInfo) => {
        let browser;
        try {
          browser = await type.launch();
        } catch (err) {
          if (!/Executable doesn't exist/.test(String(err))) throw err;
          testInfo.annotations.push({ type: "skipped", description: `${type.name()} is not installed` });
          return;
        }
        const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, baseURL: B });
        try {
          await open(page, W1);
          if (banner) {
            // Same reservation hub/src/pwa.ts makes for the real banner.
            await page.evaluate(() => {
              const b = document.createElement("button");
              b.id = "update-prompt";
              b.textContent = "Update ready, tap to refresh";
              b.style.cssText = "position:fixed;top:0;left:0;right:0;min-height:44px;z-index:9";
              document.body.append(b);
              document.documentElement.style.setProperty("--update-banner-h", `calc(0.5rem + ${b.offsetHeight}px + 0.25rem)`);
            });
          }
          const measure = async () => {
            await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
            const m = await page.evaluate(() => {
              const de = document.documentElement;
              const kb = document.querySelector("#keyboard")!.getBoundingClientRect();
              const tiles = [...document.querySelectorAll("#grid .tile")].map((t) => {
                const r = t.getBoundingClientRect();
                return { w: r.width, h: r.height, top: r.top, left: r.left, right: r.right, bottom: r.bottom };
              });
              return { kbBottom: kb.bottom, kbTop: kb.top, ih: window.innerHeight, iw: window.innerWidth, sh: de.scrollHeight, sw: de.scrollWidth, tiles };
            });
            expect(m.kbBottom).toBeLessThanOrEqual(m.ih);
            expect(m.sh).toBeLessThanOrEqual(m.ih);
            expect(m.sw).toBeLessThanOrEqual(m.iw);
            expect(m.tiles).toHaveLength(30);
            for (const t of m.tiles) {
              expect(Math.abs(t.w - t.h)).toBeLessThan(0.5);
              expect(t.w).toBeGreaterThanOrEqual(vp.min);
              expect(t.top).toBeGreaterThanOrEqual(0);
              expect(t.left).toBeGreaterThanOrEqual(0);
              expect(t.right).toBeLessThanOrEqual(m.iw);
              expect(t.bottom).toBeLessThanOrEqual(m.kbTop + 0.5);
            }
          };
          await measure();
          for (const g of wrongs(W1, 5)) await guess(page, g);
          await page.keyboard.type(wrongs(W1, 1, 5)[0]!); // sixth row filled, not submitted
          await measure();
        } finally {
          await browser.close();
        }
      });
    }
  }
}
