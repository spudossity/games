import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build, type BuildResult } from "../scripts/build";

const repo = path.resolve(import.meta.dirname, "..");
let tmp: string;
let dist: string;
let result: BuildResult;
let files: string[];

async function walk(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const d of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.posix.join(rel, d.name);
    if (d.isDirectory()) out.push(...(await walk(dir, r)));
    else out.push(r);
  }
  return out;
}

beforeAll(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "games-words-"));
  dist = path.join(tmp, "dist");
  result = await build(repo, dist, "9.9.9");
  files = (await walk(dist)).filter((f) => f.startsWith("words/"));
}, 120_000);

afterAll(() => rm(tmp, { recursive: true, force: true }));

describe("words build", () => {
  it("W17 words files are precached", async () => {
    const asset = (re: RegExp) => files.filter((f) => re.test(f));
    expect(files).toContain("words/index.html");
    expect(files).toContain("words/icon.svg");
    expect(files).toContain("words/licenses.txt");
    expect(asset(/^words\/assets\/index-[^/]+\.js$/)).toHaveLength(1);
    expect(asset(/^words\/assets\/index-[^/]+\.css$/)).toHaveLength(1);
    expect(asset(/^words\/assets\/answers-[^/]+\.json$/)).toHaveLength(1);
    expect(asset(/^words\/assets\/guesses-[^/]+\.json$/)).toHaveLength(1);
    for (const f of files) expect(result.precache).toContain(`/games/${f}`);
    expect(result.precache).toContain("/games/words/");
    // Not shipped: generator, deny list and the id snapshot.
    expect(files.filter((f) => /generate\.py|deny\.txt|snapshot/.test(f))).toEqual([]);
    const licenses = await readFile(path.join(dist, "words", "licenses.txt"), "utf8");
    expect(licenses).toMatch(/SCOWL/);
    expect(licenses).toMatch(/ENABLE/);
    expect(licenses).toMatch(/Public Domain/i);
    const html = await readFile(path.join(dist, "words", "index.html"), "utf8");
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/);
    expect(html).toContain('id="version"');
    expect(html).toContain("viewport-fit=cover");
  });
});
