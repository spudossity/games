import type { CatalogEntry } from "./catalog";

const KNOWN_KEY = "hub:known-games";

/** Read-only count of distinct completed Words; 0 when missing or invalid. Does not import the Words bundle. */
export function wordsPlayedCount(storage: Storage): number {
  try {
    const raw = JSON.parse(storage.getItem("words:progress") ?? "null") as { schemaVersion?: unknown; played?: unknown } | null;
    const played = raw?.played;
    if (raw?.schemaVersion !== 1 || typeof played !== "object" || played === null || Array.isArray(played)) return 0;
    return Object.keys(played).length;
  } catch {
    return 0;
  }
}

export function renderTiles(root: HTMLElement, entries: readonly CatalogEntry[], storage?: Storage): void {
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
    if (entry.id === "words" && storage) {
      const count = document.createElement("span");
      count.className = "tile-count";
      count.textContent = `${wordsPlayedCount(storage)} played`;
      a.append(count);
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
