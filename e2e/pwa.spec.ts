import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// These tests run against e2e/serve.ts: fixture releases v1 (alpha, beta), v2 (+gamma), v3 (-gamma).
const B = "http://localhost:4174";
test.use({ baseURL: B });
test.setTimeout(60_000);

const PROMPT = "#update-prompt";

async function setRelease(request: APIRequestContext, release: string, fail = "") {
  await request.get(`${B}/__set?release=${release}&fail=${encodeURIComponent(fail)}`);
  await request.get(`${B}/__log?clear`);
}

async function serverLog(request: APIRequestContext): Promise<{ path: string; cache: string }[]> {
  return (await request.get(`${B}/__log`)).json();
}

/** Online first visit: wait until the worker is active, controls the page and reports ready. */
async function firstVisit(page: Page) {
  await page.goto("/games/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(page.locator("#offline-status")).toHaveText("Ready for offline use");
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

/** Triggers an update check (past the throttle) without navigating. */
async function check(page: Page) {
  await page.waitForTimeout(3100);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
}

async function cacheNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await caches.keys()).sort());
}

/** v1 installed, then `release` published and downloaded: the prompt is showing on the hub. */
async function publishAndPrompt(page: Page, request: APIRequestContext, release: string) {
  await setRelease(request, release);
  await check(page);
  await expect(page.locator(PROMPT)).toHaveText("Update ready, tap to refresh");
}

async function acceptUpdate(page: Page) {
  const loaded = page.waitForEvent("load");
  await page.locator(PROMPT).click();
  await loaded;
}

test.beforeEach(async ({ request }) => {
  await setRelease(request, "v1");
});

test("AC2 installable: manifest, icons, Apple meta and SW fetch handler", async ({ page, context, browserName }) => {
  await firstVisit(page);
  if (browserName === "chromium") {
    const cdp = await context.newCDPSession(page);
    await expect
      .poll(async () => (await cdp.send("Page.getInstallabilityErrors")).installabilityErrors.length)
      .toBe(0);
  }
  for (const sel of [
    'link[rel="manifest"][href="/games/manifest.webmanifest"]',
    'link[rel="apple-touch-icon"][href="/games/icons/apple-touch-icon.png"]',
    'meta[name="apple-mobile-web-app-capable"][content="yes"]',
    'meta[name="mobile-web-app-capable"][content="yes"]',
    'meta[name="apple-mobile-web-app-title"][content="Games"]',
  ]) {
    await expect(page.locator(sel)).toHaveCount(1);
  }
});

test("AC3 offline play after one online visit; update applied on next online launch", async ({
  page,
  context,
  request,
}) => {
  await firstVisit(page);
  const failed: string[] = [];
  page.on("requestfailed", (r) => failed.push(r.url()));
  await context.setOffline(true);
  for (const [url, title] of [
    ["/games/alpha/", "alpha 1.0.0"],
    ["/games/beta/", "beta 1.0.0"],
    ["/games/", "Games"],
  ] as const) {
    await page.goto(url);
    await expect(page.locator("h1")).toHaveText(title);
  }
  expect(failed).toEqual([]);
  await context.setOffline(false);

  // Publish v2, download it, ignore the prompt; the next online launch of the hub applies it.
  await publishAndPrompt(page, request, "v2");
  const loaded = page.waitForEvent("load");
  await page.goto("/games/");
  await loaded;
  await expect(page.locator("#version")).toHaveText("Version 2.0.0");
});

test("AC15 links stay same-window inside the manifest scope", async ({ page }) => {
  // Real-device check (installed iPhone app, no Safari) is manual; this verifies the preconditions.
  await firstVisit(page);
  await expect(page.locator("a.tile")).toHaveCount(2);
  for (const url of ["/games/", "/games/alpha/"]) {
    await page.goto(url);
    for (const a of await page.locator("a").all()) {
      expect(await a.getAttribute("target")).toBeNull();
      expect(new URL((await a.getAttribute("href"))!, B).pathname.startsWith("/games/")).toBe(true);
    }
  }
  const manifest = await (await page.request.get("/games/manifest.webmanifest")).json();
  expect(manifest.scope).toBe("/games/");
  expect(manifest.display).toBe("standalone");
});

test("AC16 one worker, scope /games/, nothing outside, only games-* caches deleted", async ({
  page,
  context,
  request,
}) => {
  await firstVisit(page);
  await page.goto("/games/alpha/");
  const regs = await page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistrations()).map((r) => ({ scope: r.scope, script: r.active?.scriptURL })),
  );
  expect(regs).toEqual([{ scope: `${B}/games/`, script: `${B}/games/sw.js` }]);
  expect(await page.locator('link[rel="manifest"]').count()).toBe(1);
  expect(await page.locator('link[rel="manifest"]').getAttribute("href")).toBe("/games/manifest.webmanifest");

  // Outside /games/ the worker does not respond: offline, the fetch fails instead of returning a 404.
  await page.evaluate(() => caches.open("other-cache"));
  await page.evaluate(() => caches.open("games-stale"));
  await context.setOffline(true);
  const outside = await page.evaluate(() => fetch("/games-other/x.txt").then(() => "response", () => "network-error"));
  expect(outside).toBe("network-error");
  const missing = await page.evaluate(() => fetch("/games/nope.txt").then((r) => r.status));
  expect(missing).toBe(404);
  await context.setOffline(false);

  // An update activation removes games-* (old release, stale) and leaves other caches alone.
  await page.goto("/games/");
  await publishAndPrompt(page, request, "v2");
  await acceptUpdate(page);
  await expect.poll(() => cacheNames(page)).toEqual(["games-2.0.0", "other-cache"]);
});

test("AC17 a game added to the catalog is warmed by one online hub visit and opens offline", async ({
  page,
  context,
  request,
}) => {
  await firstVisit(page);
  await expect(page.locator('a.tile[data-game-id="gamma"]')).toHaveCount(0);
  await publishAndPrompt(page, request, "v2");
  await acceptUpdate(page);
  await expect(page.locator('a.tile[data-game-id="gamma"]')).toHaveCount(1);
  await context.setOffline(true);
  await page.locator('a.tile[data-game-id="gamma"]').click();
  await expect(page.locator("h1")).toHaveText("gamma 2.0.0");
});

test("AC18 removed game: caches deleted, listing updated, other progress kept, its data purged", async ({
  page,
  context,
  request,
}) => {
  await firstVisit(page);
  await publishAndPrompt(page, request, "v2");
  await acceptUpdate(page);
  await expect(page.locator("a.tile")).toHaveCount(3);
  await page.evaluate(() => {
    localStorage.setItem("alpha:progress", "7");
    localStorage.setItem("gamma:progress", "9");
  });
  await page.goto("/games/"); // hub launch records gamma in hub:known-games

  await publishAndPrompt(page, request, "v3");
  await acceptUpdate(page);
  await expect(page.locator("a.tile")).toHaveCount(2);
  await expect(page.locator('a.tile[data-game-id="gamma"]')).toHaveCount(0);
  expect(await cacheNames(page)).toEqual(["games-3.0.0"]);
  expect(await page.evaluate(() => localStorage.getItem("alpha:progress"))).toBe("7");
  expect(await page.evaluate(() => localStorage.getItem("gamma:progress"))).toBeNull();

  await context.setOffline(true);
  const status = await page.evaluate(() => fetch("/games/gamma/").then((r) => r.status));
  expect(status).toBe(404);
  await page.goto("/games/alpha/");
  await expect(page.locator("h1")).toHaveText("alpha 3.0.0");
});

test("AC20 AC24 updates and new games arrive without reinstall; version shown in the footer", async ({
  page,
  request,
}) => {
  await firstVisit(page);
  await expect(page.locator("#version")).toHaveText("Version 1.0.0");
  await publishAndPrompt(page, request, "v2");
  await expect(page.locator("#version")).toHaveText("Version 1.0.0"); // running page keeps its version
  await acceptUpdate(page);
  await expect(page.locator("#version")).toHaveText("Version 2.0.0");
  await expect(page.locator("a.tile")).toHaveCount(3);
});

test("AC21 update check on launch, pageshow, visible and online, revalidating sw.js", async ({ page, request }) => {
  test.setTimeout(90_000);
  await firstVisit(page);
  const swRequests = async () => (await serverLog(request)).filter((e) => e.path === "/games/sw.js");
  const triggers: [string, () => unknown][] = [
    ["online", () => window.dispatchEvent(new Event("online"))],
    ["pageshow", () => window.dispatchEvent(new Event("pageshow"))],
    [
      "visibilitychange",
      () => {
        Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      },
    ],
  ];
  for (const [, fire] of triggers) {
    await request.get(`${B}/__log?clear`);
    await page.waitForTimeout(3100);
    await page.evaluate(fire);
    await expect.poll(async () => (await swRequests()).length).toBeGreaterThan(0);
    expect((await swRequests())[0]!.cache).toMatch(/no-cache|max-age=0/);
  }
  // Launch: a fresh load fetches sw.js again.
  await request.get(`${B}/__log?clear`);
  await page.goto("/games/");
  await expect.poll(async () => (await swRequests()).length).toBeGreaterThan(0);
});

test("AC22 AC23 background download, prompt, no auto-reload, progress survives", async ({ page, context, request }) => {
  await firstVisit(page);
  await page.goto("/games/alpha/");
  await expect(page.locator("h1")).toHaveText("alpha 1.0.0");
  await page.evaluate(() => {
    localStorage.setItem("alpha:progress", "7");
    (window as unknown as { marker: number }).marker = 1;
  });
  const other = await context.newPage();
  await other.goto("/games/beta/");
  await other.evaluate(() => ((window as unknown as { marker: number }).marker = 1));

  await setRelease(request, "v2");
  await check(page);
  await expect(page.locator(PROMPT)).toHaveText("Update ready, tap to refresh");
  await page.waitForTimeout(1000);
  // Downloaded in the background: no reload, the running game is untouched.
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
  await expect(page.locator("h1")).toHaveText("alpha 1.0.0");

  let saved = false;
  await page.exposeFunction("markSaved", () => (saved = true));
  await page.evaluate(() => window.addEventListener("games:before-update", () => void (window as any).markSaved()));
  let loads = 0;
  page.on("load", () => loads++);
  await acceptUpdate(page);
  expect(saved).toBe(true);
  await expect(page.locator("h1")).toHaveText("alpha 2.0.0");
  expect(loads).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem("alpha:progress"))).toBe("7");

  // The other window shows the prompt but never reloads on its own.
  await expect(other.locator(PROMPT)).toBeVisible();
  await other.waitForTimeout(1000);
  expect(await other.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
});

test("AC22 a cold launch directly into a game shows the prompt instead of reloading", async ({ page, request }) => {
  await firstVisit(page);
  await publishAndPrompt(page, request, "v2");
  await page.goto("/games/alpha/");
  await expect(page.locator(PROMPT)).toBeVisible();
  await page.evaluate(() => ((window as unknown as { marker: number }).marker = 1));
  await page.waitForTimeout(1000);
  await expect(page.locator("h1")).toHaveText("alpha 1.0.0");
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
});

test("AC22 a game page never auto-reloads when another page applies the update", async ({ page, context, request }) => {
  await firstVisit(page);
  await page.goto("/games/alpha/");
  await expect(page.locator("h1")).toHaveText("alpha 1.0.0");
  await publishAndPrompt(page, request, "v2");
  await page.evaluate(() => ((window as unknown as { marker: number }).marker = 1));
  const hub = await context.newPage();
  const loaded = hub.waitForEvent("load");
  await hub.goto("/games/");
  await loaded;
  await expect(hub.locator("#version")).toHaveText("Version 2.0.0");
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
  await expect(page.locator("h1")).toHaveText("alpha 1.0.0");
});

test("AC25 failed precache keeps the current version working; a later good release installs", async ({
  page,
  context,
  request,
}) => {
  await firstVisit(page);
  await setRelease(request, "v2", "/games/gamma/");
  await check(page);
  await expect
    .poll(async () => (await serverLog(request)).some((e) => e.path.startsWith("/games/gamma/")))
    .toBe(true);
  await page.waitForTimeout(800);
  await expect(page.locator(PROMPT)).toHaveCount(0);
  expect(await cacheNames(page)).toEqual(["games-1.0.0"]);
  await page.goto("/games/alpha/");
  await expect(page.locator("h1")).toHaveText("alpha 1.0.0");

  // Offline: no check is attempted and play continues.
  await context.setOffline(true);
  await check(page);
  await page.reload();
  await expect(page.locator("h1")).toHaveText("alpha 1.0.0");
  await expect(page.locator(PROMPT)).toHaveCount(0);
  await context.setOffline(false);

  // Recovery once the release is healthy.
  await setRelease(request, "v2");
  await check(page);
  await expect(page.locator(PROMPT)).toBeVisible();
});

test("AC34 /games and /games/<id> redirect online; offline /games/<id> serves the cached shell", async ({
  page,
  context,
  request,
}) => {
  // This server mimics the nginx redirects; the real nginx response is covered by the container test.
  for (const [from, to] of [
    ["/games", "/games/"],
    ["/games/alpha", "/games/alpha/"],
  ] as const) {
    const r = await request.get(from, { maxRedirects: 0 });
    expect(r.status()).toBe(301);
    expect(r.headers()["location"]).toBe(to);
  }
  await firstVisit(page);
  await context.setOffline(true);
  await page.goto("/games/alpha"); // no trailing slash
  await expect(page.locator("h1")).toHaveText("alpha 1.0.0");
  expect(new URL(page.url()).pathname).toBe("/games/alpha");

  await page.goto("/games/");
  const hrefs = await page.evaluate(() => [...document.querySelectorAll("a")].map((a) => new URL(a.href).pathname));
  await page.goto("/games/alpha/");
  hrefs.push(...(await page.evaluate(() => [...document.querySelectorAll("a")].map((a) => new URL(a.href).pathname))));
  expect(hrefs.length).toBeGreaterThan(0);
  expect(hrefs).not.toContain("/games");
});

test("precache holds every emitted file", async ({ page, request }) => {
  await firstVisit(page);
  const files: string[] = ((await (await request.get(`${B}/__files`)).json()) as string[]).filter(
    (f) => f !== "/games/sw.js",
  );
  const cached = await page.evaluate(async () => {
    const cache = await caches.open("games-1.0.0");
    return (await cache.keys()).map((r) => new URL(r.url).pathname);
  });
  for (const f of files) expect(cached).toContain(f);
  expect(cached).not.toContain("/games/sw.js");
});

test("no CSP violation while loading, registering and playing offline", async ({ page, context }) => {
  await context.route("**/games/**", async (route) => {
    const res = await route.fetch();
    await route.fulfill({
      response: res,
      headers: {
        ...res.headers(),
        "content-security-policy": "default-src 'self'; base-uri 'self'; object-src 'none'",
      },
    });
  });
  const violations: string[] = [];
  await page.addInitScript(() =>
    document.addEventListener("securitypolicyviolation", (e) => console.error(`CSP:${e.violatedDirective}`)),
  );
  page.on("console", (m) => {
    if (m.text().startsWith("CSP:")) violations.push(m.text());
  });
  await firstVisit(page);
  await page.goto("/games/alpha/");
  await page.waitForTimeout(500);
  expect(violations).toEqual([]);
});
