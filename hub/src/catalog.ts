export type GameId = string & { readonly __brand: "GameId" };

export interface CatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly icon: string;
  readonly description: string;
  readonly minAge?: number;
  /** Optional level labels shown on the tile, in display order. */
  readonly levels?: readonly string[];
}

const ID_PATTERN = /^[a-z][a-z0-9-]*$/;

export function parseGameId(id: unknown): GameId {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) {
    throw new Error(`invalid game id: ${JSON.stringify(id)}`);
  }
  if (id === "hub") throw new Error('game id "hub" is reserved');
  return id as GameId;
}

function parseEntry(raw: unknown, index: number): CatalogEntry {
  const where = `catalog[${index}]`;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${where}: entry must be an object`);
  }
  const e = raw as Record<string, unknown>;
  const id = parseGameId(e["id"]);
  for (const key of ["name", "path", "icon", "description"] as const) {
    if (typeof e[key] !== "string" || e[key] === "") {
      throw new Error(`${where} (${id}): "${key}" must be a non-empty string`);
    }
  }
  const path = e["path"] as string;
  const icon = e["icon"] as string;
  if (path !== `/games/${id}/`) throw new Error(`${where} (${id}): path must equal /games/${id}/`);
  if (!icon.startsWith(`/games/${id}/`)) {
    throw new Error(`${where} (${id}): icon must be under /games/${id}/`);
  }
  const minAge = e["minAge"];
  if (minAge !== undefined && (typeof minAge !== "number" || !Number.isInteger(minAge) || minAge < 0)) {
    throw new Error(`${where} (${id}): minAge must be a non-negative integer`);
  }
  const levels = e["levels"];
  if (
    levels !== undefined &&
    (!Array.isArray(levels) || levels.length === 0 || levels.some((l) => typeof l !== "string" || l === ""))
  ) {
    throw new Error(`${where} (${id}): levels must be a non-empty array of non-empty strings`);
  }
  return {
    id,
    name: e["name"] as string,
    path,
    icon,
    description: e["description"] as string,
    ...(minAge === undefined ? {} : { minAge }),
    ...(levels === undefined ? {} : { levels: levels as string[] }),
  };
}

/** Validates a parsed games.json. Throws on any invalid entry or duplicate id. */
export function parseCatalog(raw: unknown): readonly CatalogEntry[] {
  if (!Array.isArray(raw)) throw new Error("catalog must be an array");
  const entries = raw.map(parseEntry);
  const seen = new Set<string>();
  for (const { id } of entries) {
    if (seen.has(id)) throw new Error(`duplicate game id: ${id}`);
    seen.add(id);
  }
  return entries;
}

/** Build-time check: catalog ids and folders under games/ must match one to one. */
export function checkCatalogFolders(entries: readonly CatalogEntry[], folders: readonly string[]): void {
  const ids = new Set(entries.map((e) => e.id));
  const dirs = new Set(folders);
  for (const id of ids) {
    if (!dirs.has(id)) throw new Error(`catalog entry "${id}" has no folder under games/`);
  }
  for (const dir of dirs) {
    if (!ids.has(dir)) throw new Error(`folder games/${dir} has no catalog entry`);
  }
}
