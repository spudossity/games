import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { build } from "../scripts/build";

const repo = path.resolve(import.meta.dirname, "..");
const roots: string[] = [];

async function tmpRoot(catalog: string, folders: string[] = []): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "games-build-"));
  roots.push(root);
  await cp(path.join(repo, "hub"), path.join(root, "hub"), { recursive: true });
  await writeFile(path.join(root, "hub", "games.json"), catalog);
  for (const f of folders) await mkdir(path.join(root, "games", f), { recursive: true });
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});

const e = (id: string) =>
  JSON.stringify({ id, name: id, path: `/games/${id}/`, icon: `/games/${id}/i.png`, description: "d" });

describe("build", () => {
  it("fails on a duplicate id", async () => {
    const root = await tmpRoot(`[\n${e("a")},\n${e("a")}\n]\n`, ["a"]);
    await expect(build(root)).rejects.toThrow(/duplicate game id/);
  });
  it("fails when a catalog entry has no folder", async () => {
    const root = await tmpRoot(`[\n${e("a")}\n]\n`);
    await expect(build(root)).rejects.toThrow(/no folder/);
  });
  it("fails when a folder has no catalog entry", async () => {
    const root = await tmpRoot("[]\n", ["orphan"]);
    await expect(build(root)).rejects.toThrow(/no catalog entry/);
  });
  it("emits one site under /games/ with external assets only", async () => {
    const root = await tmpRoot("[]\n");
    await build(root);
    const dist = path.join(root, "dist");
    const html = await readFile(path.join(dist, "index.html"), "utf8");
    expect(html).toMatch(/src="\/games\/assets\/[^"]+\.js"/);
    expect(html).toMatch(/href="\/games\/assets\/[^"]+\.css"/);
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/);
    expect(html).not.toMatch(/<style|\son[a-z]+=|style=/);
    expect(await readFile(path.join(dist, "games.json"), "utf8")).toBe("[]\n");
    for (const f of await readdir(path.join(dist, "assets"))) {
      if (f.endsWith(".css")) expect(await readFile(path.join(dist, "assets", f), "utf8")).not.toContain("data:");
    }
  }, 60_000);
});
