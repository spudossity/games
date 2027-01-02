// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { parseCatalog } from "../hub/src/catalog";
import { purgeRemovedGames, renderTiles } from "../hub/src/hub";

const fixture = parseCatalog([
  { id: "alpha", name: "Alpha", path: "/games/alpha/", icon: "/games/alpha/i.png", description: "a" },
  { id: "beta", name: "Beta", path: "/games/beta/", icon: "/games/beta/i.png", description: "b" },
]);

describe("hub rendering", () => {
  it("renders fixture tiles as same-window links", () => {
    const root = document.createElement("main");
    renderTiles(root, fixture);
    const tiles = root.querySelectorAll<HTMLAnchorElement>("a.tile");
    expect(tiles).toHaveLength(2);
    expect(tiles[0]?.getAttribute("href")).toBe("/games/alpha/");
    expect(tiles[0]?.textContent).toBe("Alpha");
    expect(tiles[0]?.hasAttribute("target")).toBe(false);
  });
  it("lists optional levels on the tile in order", () => {
    const [entry] = parseCatalog([
      { id: "gamma", name: "Gamma", path: "/games/gamma/", icon: "/games/gamma/i.png", description: "g", levels: ["One", "Two"] },
    ]);
    const root = document.createElement("main");
    renderTiles(root, [entry!]);
    expect([...root.querySelectorAll(".tile-levels li")].map((li) => li.textContent)).toEqual(["One", "Two"]);
    expect(() => parseCatalog([{ ...entry, levels: [] }])).toThrow(/levels/);
  });
  it("renders an empty catalog without tiles", () => {
    const root = document.createElement("main");
    renderTiles(root, []);
    expect(root.querySelectorAll("a.tile")).toHaveLength(0);
    expect(root.textContent).toContain("No games yet");
  });
});

describe("purge of removed games", () => {
  beforeEach(() => localStorage.clear());
  it("deletes only the prefix of previously known, now removed games", () => {
    localStorage.setItem("hub:known-games", JSON.stringify(["alpha", "gone"]));
    localStorage.setItem("gone:save", "1");
    localStorage.setItem("gone:other", "1");
    localStorage.setItem("alpha:save", "1");
    localStorage.setItem("unrecorded:save", "1");
    localStorage.setItem("hub:settings", "1");
    purgeRemovedGames(localStorage, fixture.slice(0, 1));
    expect(localStorage.getItem("gone:save")).toBeNull();
    expect(localStorage.getItem("gone:other")).toBeNull();
    expect(localStorage.getItem("alpha:save")).toBe("1");
    expect(localStorage.getItem("unrecorded:save")).toBe("1");
    expect(localStorage.getItem("hub:settings")).toBe("1");
    expect(JSON.parse(localStorage.getItem("hub:known-games") ?? "")).toEqual(["alpha"]);
  });
  it("survives corrupt known-games data", () => {
    localStorage.setItem("hub:known-games", "{nope");
    expect(() => purgeRemovedGames(localStorage, fixture)).not.toThrow();
    expect(JSON.parse(localStorage.getItem("hub:known-games") ?? "")).toEqual(["alpha", "beta"]);
  });
});
