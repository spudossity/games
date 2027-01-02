// Test server for the PWA e2e: builds releases v1..v3 from fixture games and serves the
// active one under /games/ with the cache headers and redirects nginx will use.
// Control: GET /__set?release=v2[&fail=/games/gamma/]   GET /__log   GET /__log?clear   GET /__files
import { createServer } from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { build } from "../scripts/build";
import { writeFixtureRoot } from "./fixture";

const PORT = 4174;
const base = path.resolve(import.meta.dirname, "..", ".e2e");

// `real` releases are builds of this repository (the actual games), used by e2e/words.spec.ts.
const RELEASES: Record<string, { version: string; games: string[]; real?: boolean }> = {
  v1: { version: "1.0.0", games: ["alpha", "beta"] },
  v2: { version: "2.0.0", games: ["alpha", "beta", "gamma"] },
  v3: { version: "3.0.0", games: ["alpha", "beta"] },
  w1: { version: "1.0.0", games: [], real: true },
  w2: { version: "2.0.0", games: [], real: true },
};

const CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

async function files(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const d of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.posix.join(rel, d.name);
    if (d.isDirectory()) out.push(...(await files(dir, r)));
    else out.push(r);
  }
  return out;
}

for (const [name, r] of Object.entries(RELEASES)) {
  if (r.real) {
    await build(path.resolve(import.meta.dirname, ".."), path.join(base, name, "dist"), r.version);
    continue;
  }
  const root = path.join(base, name, "root");
  await writeFixtureRoot(root, r.games, r.version);
  await build(root, path.join(base, name, "dist"), r.version);
}

let release = "v1";
let failPrefix = "";
let log: { path: string; cache: string }[] = [];

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const p = url.pathname;
  const send = (status: number, body: string | Buffer, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-security-policy": CSP, ...headers });
    res.end(body);
  };
  if (p === "/__set") {
    release = url.searchParams.get("release") ?? release;
    failPrefix = url.searchParams.get("fail") ?? "";
    return send(200, "ok");
  }
  if (p === "/__log") {
    const body = JSON.stringify(log);
    if (url.searchParams.has("clear")) log = [];
    return send(200, body, { "content-type": "application/json" });
  }
  const dist = path.join(base, release, "dist");
  if (p === "/__files") {
    return send(200, JSON.stringify((await files(dist)).map((f) => `/games/${f}`)), {
      "content-type": "application/json",
    });
  }
  if (p === "/outside.txt" || p.startsWith("/games-other/")) return send(200, "outside");
  const entry = { path: p, cache: "" };
  log.push(entry);
  if (failPrefix && p.startsWith(failPrefix)) return send(503, "down");
  if (p === "/games") return send(301, "", { location: "/games/" });
  if (!p.startsWith("/games/")) return send(404, "not found");
  let rel = decodeURIComponent(p.slice("/games/".length));
  const file = path.join(dist, rel);
  if (!file.startsWith(dist)) return send(400, "bad");
  const st = await stat(file).catch(() => null);
  if (st?.isDirectory()) {
    if (!p.endsWith("/")) return send(301, "", { location: `${p}/` });
    rel = path.posix.join(rel, "index.html");
  } else if (!st) return send(404, "not found");
  const body = await readFile(path.join(dist, rel));
  const immutable = rel.includes("assets/");
  entry.cache = immutable ? "public, max-age=31536000, immutable" : "no-cache";
  send(200, body, {
    "content-type": TYPES[path.extname(rel)] ?? "application/octet-stream",
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
  });
}).listen(PORT, () => console.log(`e2e server on ${PORT}`));
