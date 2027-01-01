import { copyFile, mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as viteBuild } from "vite";
import { checkCatalogFolders, parseCatalog, type CatalogEntry } from "../hub/src/catalog";

export async function readCatalog(root: string): Promise<readonly CatalogEntry[]> {
  return parseCatalog(JSON.parse(await readFile(path.join(root, "hub", "games.json"), "utf8")));
}

async function gameFolders(root: string): Promise<string[]> {
  try {
    const dirents = await readdir(path.join(root, "games"), { withFileTypes: true });
    return dirents.filter((d) => d.isDirectory()).map((d) => d.name);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/** Validates the catalog against games/ and returns it. Throws on any mismatch. */
export async function validate(root: string): Promise<readonly CatalogEntry[]> {
  const entries = await readCatalog(root);
  checkCatalogFolders(entries, await gameFolders(root));
  return entries;
}

function viteConfig(dir: string, base: string, outDir: string, emptyOutDir: boolean) {
  return {
    configFile: false as const,
    logLevel: "warn" as const,
    root: dir,
    base,
    build: { outDir, emptyOutDir, assetsInlineLimit: 0 },
  };
}

export async function build(root: string, outDir = path.join(root, "dist")): Promise<void> {
  const entries = await validate(root);
  await rm(outDir, { recursive: true, force: true });
  await viteBuild(viteConfig(path.join(root, "hub"), "/games/", outDir, true));
  await copyFile(path.join(root, "hub", "games.json"), path.join(outDir, "games.json"));
  for (const { id } of entries) {
    await mkdir(path.join(outDir, id), { recursive: true });
    await viteBuild(viteConfig(path.join(root, "games", id), `/games/${id}/`, path.join(outDir, id), true));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
