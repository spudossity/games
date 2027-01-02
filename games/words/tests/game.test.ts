import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { newGame, score, submit } from "../src/game";
import { parseWord, type Marks, type Word } from "../src/types";

const w = (s: string): Word => parseWord(s)!;
const valid = new Set<string>(
  JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../src/guesses.json"), "utf8")) as string[],
);
const m = (s: string): Marks =>
  [...s].map((c) => ({ C: "correct", P: "present", A: "absent" })[c]) as unknown as Marks;

describe("words game", () => {
  it("W4 score duplicate letters in two passes", () => {
    expect(score(w("paper"), w("apple"))).toEqual(m("PPCPA"));
    expect(score(w("eerie"), w("crane"))).toEqual(m("AAPAC"));
    expect(score(w("apple"), w("apple"))).toEqual(m("CCCCC"));
    expect(score(w("babes"), w("abbey"))).toEqual(m("PPCCA"));
    expect(score(w("eerie"), w("level"))).toEqual(m("PCAAA"));
  });

  it("W5 game state and invalid guesses", () => {
    const answer = w("apple");
    let s = newGame();
    expect(s).toEqual({ status: "playing", guesses: [] });
    const win = submit(s, "apple", answer, valid);
    expect(win.ok).toBe(true);
    expect(win.state.status).toBe("won");

    for (const g of ["crane", "brave", "stone", "light", "proud", "ghost"]) {
      const r = submit(s, g, answer, valid);
      expect(r.ok, g).toBe(true);
      s = r.state;
    }
    expect(s.status).toBe("lost");
    expect(s.guesses).toHaveLength(6);

    let p = newGame();
    for (const bad of ["app", "zzzzz", "apples"]) {
      const r = submit(p, bad, answer, valid);
      expect(r.ok, bad).toBe(false);
      expect(r.state).toBe(p);
    }
    expect(submit(p, "APPLE", answer, valid).ok).toBe(false);
    expect(submit(win.state, "crane", answer, valid)).toEqual({ ok: false, state: win.state, reason: "finished" });
    expect(submit(s, "crane", answer, valid)).toEqual({ ok: false, state: s, reason: "finished" });
  });
});
