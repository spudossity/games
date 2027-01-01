import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");

const entry = (id: string) =>
  JSON.stringify({
    id,
    name: `Game ${id}`,
    path: `/games/${id}/`,
    icon: `/games/${id}/icon.svg`,
    description: "fixture",
  });

/**
 * Writes a throw-away repo root: the real hub/ plus fixture games. Each fixture game
 * shows `<id> <label>` (rendered by its script, so an offline shell without its
 * assets is visible) and stores progress under `<id>:progress`.
 */
export async function writeFixtureRoot(root: string, ids: readonly string[], label: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  await cp(path.join(repo, "hub"), path.join(root, "hub"), { recursive: true });
  await writeFile(path.join(root, "hub", "games.json"), `[\n${ids.map(entry).join(",\n")}\n]\n`);
  for (const id of ids) {
    const dir = path.join(root, "games", id);
    await mkdir(path.join(dir, "src"), { recursive: true });
    await mkdir(path.join(dir, "public"), { recursive: true });
    await writeFile(path.join(dir, "public", "icon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>\n`);
    await writeFile(
      path.join(dir, "index.html"),
      `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <title>${id}</title>\n  </head>\n  <body>\n    <h1 id="title"></h1>\n    <a id="back" href="/games/">Back</a>\n    <script type="module" src="/src/main.ts"></script>\n  </body>\n</html>\n`,
    );
    await writeFile(
      path.join(dir, "src", "main.ts"),
      `document.getElementById("title")!.textContent = ${JSON.stringify(`${id} ${label}`)};\n`,
    );
  }
}
