import { readFile, writeFile } from "node:fs/promises";

const catalog = JSON.parse(await readFile(new URL("../hub/games.json", import.meta.url), "utf8"));
const lines = [];
for (const entry of catalog) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id) || entry.id === "hub") {
    throw new Error("invalid game id " + entry.id);
  }
  lines.push("location = /games/" + entry.id + " {");
  lines.push("  include /etc/nginx/games/headers.conf;");
  lines.push("  return 301 /games/" + entry.id + "/;");
  lines.push("}");
}
await writeFile(
  new URL("../nginx/redirects.conf", import.meta.url),
  lines.join("\n") + (lines.length ? "\n" : ""),
);
