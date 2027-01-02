import { devices, expect, test, type Page } from "@playwright/test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { build } from "vite";
import bank from "../games/sudoku/src/puzzles.json" with { type: "json" };
import { solve } from "../games/sudoku/src/search";
import { gridFromGivens, parseGivenString } from "../games/sudoku/src/types";

const LEVELS = ["beginner", "easy", "medium", "hard", "expert"] as const;
const ROOT = path.resolve(import.meta.dirname, "..");
const puzzles = bank as { id: string; level: string; givens: string }[];

const play = (id: string) => `/games/sudoku/#/play/${id}`;

async function openGame(page: Page, id = "B-0001") {
  await page.goto(play(id));
  await expect(page.locator("#game-id")).toHaveText(`Game ${id}`);
  await expect(page.locator(".cell")).toHaveCount(81);
}

/** Solves the open puzzle through the keyboard, using the same solver as the app. */
async function solveOpenPuzzle(page: Page, id: string) {
  const p = puzzles.find((x) => x.id === id)!;
  const solution = solve(gridFromGivens(parseGivenString(p.givens)!))!;
  for (let i = 0; i < 81; i++) {
    if (p.givens[i] !== "0") continue;
    await page.locator(`.cell[data-i="${i}"]`).click();
    await page.keyboard.press(String(solution[i]));
  }
}

// ---------------------------------------------------------------- layout (AC9-AC12, AC36)

const LAYOUTS = [
  { name: "375x667 portrait", w: 375, h: 667, browser: "webkit", side: false },
  { name: "390x844 portrait", w: 390, h: 844, browser: "webkit", side: false },
  { name: "667x375 landscape", w: 667, h: 375, browser: "webkit", side: true },
  { name: "1280x800 desktop", w: 1280, h: 800, browser: "chromium", side: true },
] as const;

for (const L of LAYOUTS) {
  test.describe(`layout ${L.name}`, () => {
    test.skip(({ browserName }) => browserName !== L.browser, `${L.name} runs on ${L.browser}`);
    test.use({ viewport: { width: L.w, height: L.h } });

    test(`AC9/AC10/AC12 fits with no scroll, controls >= 44pt, cells fill the width`, async ({ page }) => {
      await openGame(page);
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
      expect(board.y).toBeGreaterThanOrEqual(0);
      expect(board.x + board.width).toBeLessThanOrEqual(L.w);
      expect(board.y + board.height).toBeLessThanOrEqual(L.h);

      // Everything is on screen: toolbar (notes, undo, redo, hint, erase), hint line and all nine digits.
      for (const sel of ["#notes", "#undo", "#redo", "#hint", "#erase", "#hintline", ".digit >> nth=0", ".digit >> nth=8"]) {
        const b = (await page.locator(sel).boundingBox())!;
        expect(b.x + b.width, sel).toBeLessThanOrEqual(L.w);
        expect(b.y + b.height, sel).toBeLessThanOrEqual(L.h);
      }
      expect(await page.locator(".digit").count()).toBe(9);

      // Controls outside the board are at least 44x44.
      for (const btn of await page.locator(".app .btn").all()) {
        const b = (await btn.boundingBox())!;
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
      }

      // Cells: at least floor(width/9) minus the board border in portrait; fill the board beside the pad otherwise.
      const cell = (await page.locator(".cell").first().boundingBox())!;
      const reference = L.side ? board.width : L.w;
      expect(cell.width).toBeGreaterThanOrEqual(Math.floor(reference / 9) - 4);
      if (!L.side) {
        expect(board.width).toBeGreaterThanOrEqual(L.w - 1); // the board fills the width
        expect(cell.width).toBeGreaterThanOrEqual(37);
      } else {
        const pad = (await page.locator(".pad").boundingBox())!;
        expect(pad.x).toBeGreaterThanOrEqual(board.x + board.width); // AC12: the pad is beside the grid
      }
    });

    test("AC36 no double-tap zoom: touch-action, viewport meta, gesturestart", async ({ page }) => {
      await openGame(page);
      expect(await page.locator("#board").evaluate((e) => getComputedStyle(e).touchAction)).toBe("pan-x pan-y");
      for (const sel of ["#undo", ".digit >> nth=0", "#hint"]) {
        expect(await page.locator(sel).evaluate((e) => getComputedStyle(e).touchAction), sel).toBe("manipulation");
      }
      const meta = await page.locator('meta[name="viewport"]').getAttribute("content");
      expect(meta).toBe("width=device-width, initial-scale=1, viewport-fit=cover");
      expect(meta).not.toMatch(/user-scalable|maximum-scale/);
      const prevented = await page
        .locator("#board")
        .evaluate((e) => {
          const ev = new Event("gesturestart", { cancelable: true, bubbles: true });
          e.dispatchEvent(ev);
          return ev.defaultPrevented;
        });
      expect(prevented).toBe(true);
    });
  });
}

test("AC11 safe-area insets are applied to the app padding", async ({ page }) => {
  await openGame(page);
  const css = await page.evaluate(async () => {
    const out: string[] = [];
    for (const l of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
      out.push(await (await fetch(l.href)).text());
    }
    return out.join("\n");
  });
  for (const side of ["top", "right", "bottom", "left"]) expect(css).toContain(`env(safe-area-inset-${side}`);
  expect(css).toContain("100dvh");
});

test("inline styles, scripts and handlers are absent (CSP)", async ({ page }) => {
  await openGame(page);
  expect(
    await page.evaluate(() => document.querySelectorAll("style, script:not([src]), [style], [onclick]").length),
  ).toBe(0);
});

// ---------------------------------------------------------------- keyboard and mouse (AC14)

test("AC14 keyboard and mouse: digits, arrows, backspace, N for notes, undo/redo", async ({ page }) => {
  await openGame(page, "B-0001");
  const givens = puzzles.find((p) => p.id === "B-0001")!.givens;
  const empties = [...givens].map((g, i) => (g === "0" ? i : -1)).filter((i) => i >= 0);
  const a = empties[0]!;
  const cell = (i: number) => page.locator(`.cell[data-i="${i}"]`);

  await cell(a).click();
  await expect(cell(a)).toHaveClass(/selected/);
  await page.keyboard.press("5");
  await expect(cell(a).locator(".val")).toHaveText("5");
  await page.keyboard.press("Backspace");
  await expect(cell(a).locator(".val")).toHaveText("");

  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".cell.selected")).toHaveAttribute("data-i", String(Math.min(80, a + 1)));
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".cell.selected")).toHaveAttribute("data-i", String(Math.min(80, a + 10)));
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".cell.selected")).toHaveAttribute("data-i", String(a));

  // N toggles notes mode; a digit then toggles a pencil note.
  await page.keyboard.press("n");
  await expect(page.locator("#notes")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("7");
  await expect(cell(a).locator(".notes i", { hasText: "7" })).toHaveCount(1);
  await expect(cell(a).locator(".val")).toHaveText("");
  await page.keyboard.press("N");
  await expect(page.locator("#notes")).toHaveAttribute("aria-pressed", "false");

  // Undo and redo with Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(cell(a).locator(".notes i")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(cell(a).locator(".notes i", { hasText: "7" })).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");

  // Given cells cannot be changed; the pad (mouse) enters digits.
  const g = [...givens].findIndex((c) => c !== "0");
  await cell(g).click();
  const before = await cell(g).locator(".val").textContent();
  await page.keyboard.press(before === "9" ? "1" : "9");
  await expect(cell(g).locator(".val")).toHaveText(before!);
  await cell(a).click();
  await page.locator('.digit[data-digit="4"]').click();
  await expect(cell(a).locator(".val")).toHaveText("4");
});

// ---------------------------------------------------------------- given vs entered digits (issue #54)

const styleOf = (page: Page, i: number) =>
  page.locator(`.cell[data-i="${i}"]`).evaluate((e) => {
    const s = getComputedStyle(e);
    return { weight: Number(s.fontWeight), color: s.color };
  });

test("G1/G2/G3/G5 given and entered digits differ in weight and colour, also after reload; givens stay locked", async ({ page }) => {
  await page.goto("/games/sudoku/");
  await page.evaluate(() => localStorage.clear());
  await openGame(page, "B-0001");
  const givens = puzzles.find((p) => p.id === "B-0001")!.givens;
  const g = [...givens].findIndex((c) => c !== "0");
  const e = [...givens].findIndex((c) => c === "0");

  await page.locator(`.cell[data-i="${e}"]`).click();
  await page.keyboard.press("4");
  await expect(page.locator(`.cell[data-i="${e}"] .val`)).toHaveText("4");

  const check = async () => {
    const given = await styleOf(page, g);
    const entered = await styleOf(page, e);
    expect(given.weight).toBeGreaterThanOrEqual(600);
    expect(entered.weight).toBeLessThan(given.weight);
    expect(entered.color).not.toBe(given.color);
  };
  await check();

  // G2: after reload from saved progress.
  await page.reload();
  await expect(page.locator(`.cell[data-i="${e}"] .val`)).toHaveText("4");
  await check();

  // G3: the given stays locked; the entered digit stays editable.
  const before = await page.locator(`.cell[data-i="${g}"] .val`).textContent();
  await page.locator(`.cell[data-i="${g}"]`).click();
  await page.keyboard.press(before === "9" ? "1" : "9");
  await expect(page.locator(`.cell[data-i="${g}"] .val`)).toHaveText(before!);
  await page.locator(`.cell[data-i="${e}"]`).click();
  await page.keyboard.press("Backspace");
  await expect(page.locator(`.cell[data-i="${e}"] .val`)).toHaveText("");
});

for (const scheme of ["light", "dark"] as const) {
  test(`G2/G4 ${scheme}: both styles differ and keep >= 4.5:1 contrast in every cell state`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openGame(page, "B-0001");
    const results = await page.evaluate(() => {
      const lum = (rgb: string) => {
        const [r, g, b] = rgb.match(/[\d.]+/g)!.slice(0, 3).map((v) => {
          const c = Number(v) / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const ratio = (a: string, b: string) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (hi! + 0.05) / (lo! + 0.05);
      };
      const cells = [...document.querySelectorAll<HTMLElement>(".cell")];
      const out: { state: string; kind: string; ratio: number; weight: number; color: string }[] = [];
      for (const [kind, c] of [["given", cells.find((x) => x.classList.contains("given"))!], ["entered", cells.find((x) => !x.classList.contains("given"))!]] as const) {
        for (const state of ["", "peer", "same", "hinted", "conflict", "selected"]) {
          c.classList.remove("peer", "same", "hinted", "conflict", "selected");
          if (state) c.classList.add(state);
          const s = getComputedStyle(c);
          out.push({ state: state || "plain", kind, ratio: ratio(s.color, s.backgroundColor), weight: Number(s.fontWeight), color: s.color });
        }
      }
      return out;
    });
    for (const r of results) expect(r.ratio, `${r.kind} on ${r.state}`).toBeGreaterThanOrEqual(4.5);
    for (const state of ["plain", "peer", "same", "hinted", "conflict", "selected"]) {
      const given = results.find((r) => r.kind === "given" && r.state === state)!;
      const entered = results.find((r) => r.kind === "entered" && r.state === state)!;
      expect(entered.weight, state).toBeLessThan(given.weight);
      expect(entered.color, state).not.toBe(given.color);
    }
  });
}

// ---------------------------------------------------------------- play by id, solved tracking, picker

test("Play by ID: valid id (any case), malformed and unknown ids show an inline error, URL works", async ({ page }) => {
  await page.goto("/games/sudoku/");
  await page.locator("#play-id").fill("m-0421");
  await page.getByRole("button", { name: "Go" }).click();
  await expect(page.locator("#game-id")).toHaveText("Game M-0421");
  await expect(page).toHaveURL(/#\/play\/M-0421$/);

  await page.goto("/games/sudoku/");
  for (const bad of ["M-9999", "Z-0001", "hello", "M-421"]) {
    await page.locator("#play-id").fill(bad);
    await page.locator("#play-id").press("Enter");
    await expect(page.locator("#id-error")).toContainText("Unknown puzzle ID");
  }
  expect(await page.locator("#game-id").count()).toBe(0);

  await page.goto(play("B-9999"));
  await expect(page.locator("#id-error")).toContainText("Unknown puzzle ID");
  await page.goto(play("%E0%A4%A"));
  await expect(page.locator("#id-error")).toContainText("Unknown puzzle ID");
});

test("empty #/play/ shows the unknown-ID message", async ({ page }) => {
  await page.goto(play(""));
  await expect(page.locator("#id-error")).toContainText("Unknown puzzle ID");
  expect(await page.locator("#game-id").count()).toBe(0);
  await expect(page).toHaveURL(/#\/$/);
});

async function expectBannerClearAndBoardInViewport(page: Page) {
  await openGame(page);
  // Wait for the worker to control the page, then fire a second controllerchange (the first is the
  // install claim, which pwa.js ignores): pwa.js shows the real banner without reloading.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event("controllerchange")));
  const banner = page.locator("#update-prompt");
  await expect(banner).toBeVisible();
  const b = (await banner.boundingBox())!;
  const vp = page.viewportSize()!;
  for (const sel of [".pad", "#board"]) {
    const r = (await page.locator(sel).boundingBox())!;
    const overlap = b.x < r.x + r.width && r.x < b.x + b.width && b.y < r.y + r.height && r.y < b.y + b.height;
    expect(overlap, `banner overlaps ${sel}`).toBe(false);
    expect(r.x, `${sel} left edge`).toBeGreaterThanOrEqual(0);
    expect(r.y, `${sel} top edge`).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width, `${sel} right edge`).toBeLessThanOrEqual(vp.width);
    expect(r.y + r.height, `${sel} bottom edge`).toBeLessThanOrEqual(vp.height);
  }
  await expect(page.locator("#game-id")).toHaveText("Game B-0001"); // still mid-game, no reload
}

test.describe("update banner on iPhone 14", () => {
  const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 14"];
  test.use(iphone);

  test("banner does not intersect the number pad or the board", async ({ page }) => {
    await expectBannerClearAndBoardInViewport(page);
  });
});

const desktopViewports: [number, number][] = [[1280, 800], [1280, 720]];
for (const [width, height] of desktopViewports) {
  test.describe(`update banner on desktop ${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test("banner clears the pad and board, and both fit the viewport", async ({ page }) => {
      await expectBannerClearAndBoardInViewport(page);
    });
  });
}

test("same id gives identical givens across visits", async ({ page }) => {
  const read = async () => page.locator(".cell.given .val").allTextContents();
  await openGame(page, "H-0042");
  const first = await read();
  await page.goto("/games/sudoku/");
  await openGame(page, "H-0042");
  expect(await read()).toEqual(first);
  const expected = puzzles.find((p) => p.id === "H-0042")!.givens;
  expect(first.join("")).toBe([...expected].filter((c) => c !== "0").join(""));
});

test("solve tracking: checkmark, per-level counts, solveCount, replay, restart, reload", async ({ page }) => {
  const id = "B-0001";
  await page.goto("/games/sudoku/");
  await page.evaluate(() => localStorage.clear());
  await openGame(page, id);
  await solveOpenPuzzle(page, id);
  await expect(page.locator(".sheet")).toContainText(`Solved ${id}!`);
  await expect(page.locator(".sheet")).toContainText("Solved 1 time.");
  let progress = await page.evaluate(() => JSON.parse(localStorage.getItem("sudoku:progress")!));
  expect(progress.schemaVersion).toBe(1);
  expect(progress.solved[id].solveCount).toBe(1);
  const best = progress.solved[id].bestTimeMs as number;

  // Picker: checkmark on the solved id, level count 1 / 1000.
  await page.goto("/games/sudoku/");
  await expect(page.locator(`.pick[data-id="${id}"] .check`)).toHaveText("✓");
  await expect(page.locator('.pick[data-id="B-0002"] .check')).toHaveCount(0);
  await expect(page.locator('.level[data-level="beginner"] .level-count')).toHaveText("1 / 1000");
  await expect(page.locator('.level[data-level="easy"] .level-count')).toHaveText("0 / 1000");

  // Replay: the board starts fresh, the puzzle stays solved, and the count increments.
  await page.locator(`.pick[data-id="${id}"]`).click();
  await expect(page.locator(".cell:not(.given) .val:not(:empty)")).toHaveCount(0);
  // Restart does not change sudoku:progress.
  await page.locator(".cell:not(.given)").first().click();
  await page.keyboard.press("1");
  await page.locator("#restart").click();
  progress = await page.evaluate(() => JSON.parse(localStorage.getItem("sudoku:progress")!));
  expect(progress.solved[id].solveCount).toBe(1);
  await solveOpenPuzzle(page, id);
  await expect(page.locator(".sheet")).toContainText("Solved 2 times.");
  progress = await page.evaluate(() => JSON.parse(localStorage.getItem("sudoku:progress")!));
  expect(progress.solved[id].solveCount).toBe(2);
  expect(progress.solved[id].bestTimeMs).toBeLessThanOrEqual(best);

  // Survives a reload, and "New game" defaults to an unsolved puzzle.
  await page.reload();
  await page.goto("/games/sudoku/");
  await expect(page.locator(`.pick[data-id="${id}"] .check`)).toHaveText("✓");
  for (let n = 0; n < 5; n++) {
    await page.locator("#new-game").click();
    await expect(page.locator("#game-id")).not.toHaveText(`Game ${id}`);
    await page.locator("a.back").click();
  }
});

test("in-progress game is saved after every action and resumes", async ({ page }) => {
  await page.goto("/games/sudoku/");
  await page.evaluate(() => localStorage.clear());
  await openGame(page, "E-0007");
  const i = [...puzzles.find((p) => p.id === "E-0007")!.givens].findIndex((c) => c === "0");
  await page.locator(`.cell[data-i="${i}"]`).click();
  await page.keyboard.press("3");
  expect(await page.evaluate(() => localStorage.getItem("sudoku:puzzle:E-0007") !== null)).toBe(true);
  await page.goto("/games/sudoku/");
  await openGame(page, "E-0007");
  await expect(page.locator(`.cell[data-i="${i}"] .val`)).toHaveText("3");
  // Unstarted puzzles are not saved.
  await openGame(page, "E-0008");
  expect(await page.evaluate(() => localStorage.getItem("sudoku:puzzle:E-0008"))).toBeNull();
});

test("a newer stored record is not overwritten and shows a message", async ({ page }) => {
  await page.goto("/games/sudoku/");
  const raw = JSON.stringify({ schemaVersion: 99, whatever: true });
  await page.evaluate((r) => localStorage.setItem("sudoku:puzzle:M-0001", r), raw);
  await openGame(page, "M-0001");
  await expect(page.locator("#hintline")).toContainText("can't be saved");
  await page.locator(".cell:not(.given)").first().click();
  await page.keyboard.press("2");
  expect(await page.evaluate(() => localStorage.getItem("sudoku:puzzle:M-0001"))).toBe(raw);
  await page.locator("#reset-puzzle").click();
  await page.keyboard.press("3");
  expect(await page.evaluate(() => localStorage.getItem("sudoku:puzzle:M-0001"))).not.toBe(raw);
});

test("hint overlay names the technique; applying is undoable", async ({ page }) => {
  await openGame(page, "B-0003");
  await page.keyboard.press("h");
  await expect(page.locator(".sheet")).toContainText("Hint:");
  await expect(page.locator(".cell.hinted").first()).toBeVisible();
  await page.locator("#apply-hint").click();
  await expect(page.locator("#undo")).toBeEnabled();
  await page.locator("#undo").click();
  await expect(page.locator("#undo")).toBeDisabled();
});

// ---------------------------------------------------------------- offline (AC1)

function distFiles(dir: string, rel = ""): string[] {
  return readdirSync(path.join(dir, rel)).flatMap((n) => {
    const r = path.posix.join(rel, n);
    return statSync(path.join(dir, r)).isDirectory() ? distFiles(dir, r) : [r];
  });
}

test("AC1 offline: every level, every picker page, and first/middle/last puzzle play from the cache", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  await page.goto("/games/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(page.locator("#offline-status")).toHaveText("Ready for offline use");
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  // The cache contains every emitted file.
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(new URL(r.url).pathname);
    return urls;
  });
  // sw.js is deliberately not precached (it must always revalidate); see e2e/pwa.spec.ts.
  for (const f of distFiles(path.join(ROOT, "dist")).filter((f) => f !== "sw.js")) expect(cached, f).toContain(`/games/${f}`);

  await context.setOffline(true);
  const failed: string[] = [];
  page.on("requestfailed", (r) => failed.push(r.url()));
  await page.goto("/games/sudoku/");
  await expect(page.locator(".level")).toHaveCount(7);

  for (const level of LEVELS) {
    await page.locator(`.level[data-level="${level}"]`).click();
    const ids: string[] = [];
    const pages = 10;
    for (let n = 0; n < pages; n++) {
      ids.push(...(await page.locator(".pick").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset["id"]!))));
      const want = n === 0 ? 0 : n === 5 ? 500 : n === pages - 1 ? 999 : -1; // first, middle and last puzzle
      if (want >= 0) {
        const target = ids[want]!;
        await page.locator(`.pick[data-id="${target}"]`).click();
        await expect(page.locator("#game-id")).toHaveText(`Game ${target}`);
        await expect(page.locator(".cell")).toHaveCount(81);
        expect(await page.locator(".cell.given").count()).toBeGreaterThanOrEqual(17);
        await page.locator("a.back").click();
        await expect(page.locator(".pick").first()).toBeVisible();
      }
      if (n < pages - 1) await page.locator(".pager .btn", { hasText: "Next" }).click();
    }
    expect(ids).toHaveLength(1000);
    expect(new Set(ids).size).toBe(1000);
    expect(ids).toEqual(puzzles.filter((p) => p.level === level).map((p) => p.id));
    // Back to page 1 for the next level.
    await page.locator(`.level[data-level="${level}"]`).click();
  }

  // Play by id and the solved list work offline.
  await page.locator("#play-id").fill("x-1000");
  await page.getByRole("button", { name: "Go" }).click();
  await expect(page.locator("#game-id")).toHaveText("Game X-1000");
  expect(failed).toEqual([]);
});

// ---------------------------------------------------------------- AC35 (WebKit, 375x667, offline)

test.describe("AC35 solve time", () => {
  test.skip(({ browserName }) => browserName !== "webkit", "AC35 is measured in WebKit");
  test.use({ viewport: { width: 375, height: 667 } });
  test.setTimeout(120_000);

  test("p95 client solve time is under 50 ms per puzzle at every level", async ({ page, context }) => {
    const out = path.join(ROOT, ".e2e", "bench");
    await build({
      configFile: false,
      logLevel: "warn",
      publicDir: false,
      build: {
        outDir: out,
        emptyOutDir: true,
        minify: true,
        target: "es2020",
        lib: { entry: path.join(ROOT, "e2e", "bench-entry.ts"), name: "bench", formats: ["iife"], fileName: () => "bench.js" },
      },
    });
    const script = readFileSync(path.join(out, "bench.js"), "utf8");
    const CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'";
    await page.route("**/games/__bench/**", (route) => {
      const html = route.request().url().endsWith("bench.js");
      return route.fulfill({
        status: 200,
        headers: { "content-security-policy": CSP, "content-type": html ? "application/javascript" : "text/html" },
        body: html ? script : '<!doctype html><title>bench</title><script src="/games/__bench/bench.js"></script>',
      });
    });
    await page.addInitScript(() => {
      (window as unknown as { csp: string[] }).csp = [];
      document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { csp: string[] }).csp.push(e.violatedDirective));
    });

    // Load the app online first, then measure offline.
    await page.goto("/games/");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect(page.locator("#offline-status")).toHaveText("Ready for offline use");
    await page.goto("/games/__bench/");
    await page.waitForFunction(() => typeof (window as unknown as { solveTimes?: unknown }).solveTimes === "function");
    await context.setOffline(true);

    const report: string[] = [];
    for (const level of LEVELS) {
      const sample = puzzles.filter((p) => p.level === level).slice(0, 100).map((p) => p.givens);
      expect(sample).toHaveLength(100);
      const times = await page.evaluate((g) => (window as unknown as { solveTimes: (g: string[]) => number[] }).solveTimes(g), sample);
      expect(times.every((t) => t >= 0)).toBe(true); // every puzzle solved
      const sorted = [...times].sort((a, b) => a - b);
      const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
      report.push(`${level}: median ${sorted[50]!.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, max ${sorted[99]!.toFixed(2)} ms`);
      expect(p95, `${level} p95`).toBeLessThan(50);
    }
    console.log(report.join("\n"));
    test.info().annotations.push({ type: "solve-time", description: report.join("; ") });
    expect(await page.evaluate(() => (window as unknown as { csp: string[] }).csp)).toEqual([]);
  });
});
