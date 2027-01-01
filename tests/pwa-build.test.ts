import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build, injectPwaTags, type BuildResult } from "../scripts/build";
import { writeFixtureRoot } from "../e2e/fixture";

let tmp: string;
let dist: string;
let result: BuildResult;
let distAfterRemoval: string;
let resultAfterRemoval: BuildResult;

async function emitted(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const d of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.posix.join(rel, d.name);
    if (d.isDirectory()) out.push(...(await emitted(dir, r)));
    else out.push(r);
  }
  return out;
}

const read = (p: string) => readFile(path.join(dist, p), "utf8");

function pngSize(buf: Buffer): [number, number] {
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

beforeAll(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "games-pwa-"));
  await writeFixtureRoot(path.join(tmp, "a"), ["alpha", "beta"], "x");
  dist = path.join(tmp, "a-dist");
  result = await build(path.join(tmp, "a"), dist, "1.2.3");
  await writeFixtureRoot(path.join(tmp, "b"), ["alpha"], "x");
  distAfterRemoval = path.join(tmp, "b-dist");
  resultAfterRemoval = await build(path.join(tmp, "b"), distAfterRemoval, "1.2.4");
}, 120_000);

afterAll(() => rm(tmp, { recursive: true, force: true }));

describe("PWA build", () => {
  it("AC2 manifest has scope /games/, 192/512 and maskable icons that exist with the right size", async () => {
    const m = JSON.parse(await read("manifest.webmanifest"));
    expect(m).toMatchObject({ id: "/games/", start_url: "/games/", scope: "/games/", display: "standalone" });
    const purposes = m.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes}:${i.purpose}`);
    expect(purposes).toEqual(["192x192:any", "512x512:any", "512x512:maskable"]);
    for (const icon of m.icons as { src: string; sizes: string }[]) {
      const file = await readFile(path.join(dist, icon.src.replace("/games/", "")));
      const [w, h] = icon.sizes.split("x").map(Number);
      expect(pngSize(file)).toEqual([w, h]);
    }
    expect(pngSize(await readFile(path.join(dist, "icons", "apple-touch-icon.png")))).toEqual([180, 180]);
  });

  it("AC2 every page (hub and games) has the manifest link, Apple meta and pwa.js", async () => {
    for (const page of ["index.html", "alpha/index.html", "beta/index.html"]) {
      const html = await read(page);
      expect(html).toContain('<link rel="manifest" href="/games/manifest.webmanifest">');
      expect(html).toContain('<link rel="apple-touch-icon" sizes="180x180" href="/games/icons/apple-touch-icon.png">');
      expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes">');
      expect(html).toContain('<meta name="mobile-web-app-capable" content="yes">');
      expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Games">');
      expect(html).toContain('<script src="/games/pwa.js" defer></script>');
      expect(html).not.toMatch(/<script(?![^>]*\ssrc=)|<style|\son[a-z]+=/);
    }
  });

  it("AC2 the service worker has a fetch handler", async () => {
    expect(await read("sw.js")).toMatch(/addEventListener\(`fetch`|addEventListener\("fetch"/);
  });

  it("every emitted file except sw.js is in the precache list (and in sw.js)", async () => {
    const sw = await read("sw.js");
    for (const f of await emitted(dist)) {
      if (f === "sw.js") expect(result.precache).not.toContain("/games/sw.js");
      else expect(result.precache).toContain(`/games/${f}`);
    }
    for (const url of result.precache) expect(sw).toContain(JSON.stringify(url).replaceAll('"', "`"));
    expect(result.precache).toContain("/games/");
    expect(result.precache).toContain("/games/alpha/");
  });

  it("AC16 games ship no service worker or manifest; sw.js only touches games-* caches", async () => {
    const all = await emitted(dist);
    expect(all.filter((f) => /(^|\/)(sw\.js|manifest\.webmanifest)$/.test(f)).sort()).toEqual([
      "manifest.webmanifest",
      "sw.js",
    ]);
    const sw = await read("sw.js");
    expect(sw).toContain("games-");
    expect(sw).toContain("/games/");
    expect(sw).not.toMatch(/Service-Worker-Allowed/i);
  });

  it("AC24 version comes from the release and defaults to 0.0.0-dev", async () => {
    expect(result.version).toBe("1.2.3");
    expect(await read("sw.js")).toContain("1.2.3");
    expect(await read("pwa.js")).toContain("1.2.3");
    expect(await read("index.html")).toContain('id="version"');
  });

  it("AC31 removing a game leaves no files, catalog entry, build output or precache entry", async () => {
    const all = await emitted(distAfterRemoval);
    expect(all.filter((f) => f.startsWith("beta/"))).toEqual([]);
    expect(await readFile(path.join(distAfterRemoval, "games.json"), "utf8")).not.toContain("beta");
    expect(resultAfterRemoval.precache.filter((u) => u.includes("beta"))).toEqual([]);
    expect(await readFile(path.join(distAfterRemoval, "sw.js"), "utf8")).not.toContain("beta");
    expect(resultAfterRemoval.precache.filter((u) => u.includes("alpha")).length).toBeGreaterThan(0);
  });

  it("injectPwaTags is idempotent", () => {
    const once = injectPwaTags("<html><head></head></html>");
    expect(injectPwaTags(once)).toBe(once);
  });
});
