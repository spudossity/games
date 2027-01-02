import type { CatalogEntry } from "./catalog";

const KNOWN_KEY = "hub:known-games";

export function renderTiles(root: HTMLElement, entries: readonly CatalogEntry[]): void {
  root.replaceChildren();
  if (entries.length === 0) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = "No games yet.";
    root.append(p);
    return;
  }
  for (const entry of entries) {
    const a = document.createElement("a");
    a.className = "tile";
    a.href = entry.path;
    a.dataset["gameId"] = entry.id;
    a.title = entry.description;
    const img = document.createElement("img");
    img.className = "tile-icon";
    img.src = entry.icon;
    img.alt = "";
    const name = document.createElement("span");
    name.className = "tile-name";
    name.textContent = entry.name;
    a.append(img, name);
    if (entry.levels !== undefined) {
      const ul = document.createElement("ul");
      ul.className = "tile-levels";
      ul.setAttribute("aria-label", "Levels");
      for (const label of entry.levels) {
        const li = document.createElement("li");
        li.textContent = label;
        ul.append(li);
      }
      a.append(ul);
    }
    root.append(a);
  }
}

function readKnown(storage: Storage): string[] {
  try {
    const raw = JSON.parse(storage.getItem(KNOWN_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Deletes saved data of games that were known before but are no longer in the
 * catalog, then records the current ids. Never touches `hub:` keys or the
 * prefix of an id that was never recorded.
 */
export function purgeRemovedGames(storage: Storage, entries: readonly CatalogEntry[]): void {
  const current = new Set(entries.map((e) => e.id));
  for (const id of readKnown(storage)) {
    if (current.has(id) || id === "hub") continue;
    const prefix = `${id}:`;
    const doomed: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(prefix)) doomed.push(key);
    }
    for (const key of doomed) storage.removeItem(key);
  }
  storage.setItem(KNOWN_KEY, JSON.stringify([...current]));
}
