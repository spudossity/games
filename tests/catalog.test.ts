import { describe, expect, it } from "vitest";
import { checkCatalogFolders, parseCatalog } from "../hub/src/catalog";

const entry = (id: string, extra: object = {}) => ({
  id,
  name: id,
  path: `/games/${id}/`,
  icon: `/games/${id}/icon.png`,
  description: "d",
  ...extra,
});

describe("catalog validation", () => {
  it("accepts an empty catalog", () => {
    expect(parseCatalog([])).toEqual([]);
  });
  it("accepts valid entries", () => {
    expect(parseCatalog([entry("sudoku", { minAge: 4 }), entry("chess")]).map((e) => e.id)).toEqual(["sudoku", "chess"]);
  });
  it("rejects a duplicate id", () => {
    expect(() => parseCatalog([entry("a"), entry("a")])).toThrow(/duplicate game id: a/);
  });
  it("rejects the reserved id hub and bad ids", () => {
    expect(() => parseCatalog([entry("hub")])).toThrow(/reserved/);
    expect(() => parseCatalog([entry("Bad_Id")])).toThrow(/invalid game id/);
  });
  it("rejects a wrong path or an icon outside the game folder", () => {
    expect(() => parseCatalog([entry("a", { path: "/games/b/" })])).toThrow(/path must equal/);
    expect(() => parseCatalog([entry("a", { icon: "/games/b/i.png" })])).toThrow(/icon must be under/);
  });
  it("fails on catalog/folder mismatch in both directions", () => {
    expect(() => checkCatalogFolders(parseCatalog([entry("a")]), [])).toThrow(/no folder/);
    expect(() => checkCatalogFolders([], ["a"])).toThrow(/no catalog entry/);
    expect(() => checkCatalogFolders(parseCatalog([entry("a")]), ["a"])).not.toThrow();
  });
});
