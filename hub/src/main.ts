import "./hub.css";
import { parseCatalog } from "./catalog";
import { purgeRemovedGames, renderTiles } from "./hub";

async function boot(): Promise<void> {
  const root = document.getElementById("games");
  if (!root) return;
  const res = await fetch(`${import.meta.env.BASE_URL}games.json`);
  if (!res.ok) throw new Error(`games.json: HTTP ${res.status}`);
  const entries = parseCatalog(await res.json());
  renderTiles(root, entries, localStorage);
  purgeRemovedGames(localStorage, entries);
}

boot().catch((err: unknown) => {
  const root = document.getElementById("games");
  if (root) root.textContent = "Could not load the game list.";
  console.error(err);
});
