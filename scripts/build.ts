import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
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

export const DEFAULT_VERSION = "0.0.0-dev";

const PWA_TAGS: readonly { marker: string; tag: string }[] = [
  { marker: 'rel="manifest"', tag: '<link rel="manifest" href="/games/manifest.webmanifest">' },
  {
    marker: 'rel="apple-touch-icon"',
    tag: '<link rel="apple-touch-icon" sizes="180x180" href="/games/icons/apple-touch-icon.png">',
  },
  { marker: 'name="apple-mobile-web-app-capable"', tag: '<meta name="apple-mobile-web-app-capable" content="yes">' },
  { marker: 'name="mobile-web-app-capable"', tag: '<meta name="mobile-web-app-capable" content="yes">' },
  { marker: 'name="apple-mobile-web-app-title"', tag: '<meta name="apple-mobile-web-app-title" content="Games">' },
  { marker: 'name="theme-color"', tag: '<meta name="theme-color" content="#1f3a5f">' },
  { marker: 'src="/games/pwa.js"', tag: '<script src="/games/pwa.js" defer></script>' },
];

/** Adds the shared manifest link, Apple meta and pwa.js script to a page if missing. */
export function injectPwaTags(html: string): string {
  const missing = PWA_TAGS.filter((t) => !html.includes(t.marker)).map((t) => `    ${t.tag}\n`);
  return missing.length === 0 ? html : html.replace("</head>", `${missing.join("")}  </head>`);
}

async function walk(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const d of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...(await walk(full, base)));
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}

/** URLs to precache: every emitted file, plus the directory URL of each index.html. */
export function precacheList(files: readonly string[]): string[] {
  const urls = new Set<string>();
  for (const f of files) {
    urls.add(`/games/${f}`);
    if (f === "index.html") urls.add("/games/");
    else if (f.endsWith("/index.html")) urls.add(`/games/${f.slice(0, -"index.html".length)}`);
  }
  return [...urls].sort();
}

async function buildScript(entry: string, outDir: string, fileName: string, define: Record<string, string>) {
  await viteBuild({
    configFile: false,
    logLevel: "warn",
    publicDir: false,
    define,
    build: {
      outDir,
      emptyOutDir: false,
      minify: true,
      target: "es2020",
      lib: { entry, name: "gamesScript", formats: ["iife"], fileName: () => fileName },
    },
  });
}

export interface BuildResult {
  readonly version: string;
  /** URLs in the service worker precache list. */
  readonly precache: readonly string[];
}

export async function build(
  root: string,
  outDir = path.join(root, "dist"),
  version = process.env["GAMES_VERSION"] || DEFAULT_VERSION,
): Promise<BuildResult> {
  const entries = await validate(root);
  await rm(outDir, { recursive: true, force: true });
  await viteBuild(viteConfig(path.join(root, "hub"), "/games/", outDir, true));
  await copyFile(path.join(root, "hub", "games.json"), path.join(outDir, "games.json"));
  for (const { id } of entries) {
    await mkdir(path.join(outDir, id), { recursive: true });
    await viteBuild(viteConfig(path.join(root, "games", id), `/games/${id}/`, path.join(outDir, id), true));
  }
  const define = { __GAMES_VERSION__: JSON.stringify(version) };
  await buildScript(path.join(root, "hub", "src", "pwa.ts"), outDir, "pwa.js", define);
  for (const f of await walk(outDir)) {
    if (!f.endsWith("index.html")) continue;
    const file = path.join(outDir, f);
    await writeFile(file, injectPwaTags(await readFile(file, "utf8")));
  }
  const precache = precacheList([...(await walk(outDir)), "sw.js"]);
  await buildScript(path.join(root, "hub", "sw.ts"), outDir, "sw.js", {
    ...define,
    __GAMES_FILES__: JSON.stringify(precache),
  });
  return { version, precache };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
