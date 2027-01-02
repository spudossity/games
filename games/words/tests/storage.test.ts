import { describe, expect, it } from "vitest";
import {
  finishAttempt,
  firstPlayedAt,
  gameKey,
  lastPlayedAt,
  loadGame,
  loadProgress,
  loadSettings,
  normalizeLabel,
  progressOf,
  PROGRESS_KEY,
  reconcile,
  saveGame,
  saveProgress,
  saveSettings,
  setLabel,
  solvedOnReplay,
  startAttempt,
  stats,
  SETTINGS_KEY,
  type Loaded,
} from "../src/storage";
import type { WordId, WordsProgressV1 } from "../src/types";

class MemoryStorage implements Storage {
  data = new Map<string, string>();
  failWrites = false;
  get length() {
    return this.data.size;
  }
  clear() {
    this.data.clear();
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  setItem(k: string, v: string) {
    if (this.failWrites) throw new DOMException("full", "QuotaExceededError");
    this.data.set(k, v);
  }
}

const id = (n: number) => `W-${String(n).padStart(4, "0")}` as WordId;
const t = (n: number) => new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString();
const progress = (st: Storage): WordsProgressV1 => progressOf(loadProgress(st));

/** Plays one attempt: starts it, submits `guesses` guesses, finishes with `result`. */
function play(st: Storage, word: WordId, n: number, result: "won" | "lost", count: number) {
  const game = startAttempt(word, t(n * 2), st);
  const guesses = Array.from({ length: count }, () => "crane");
  const saved = { ...game, guesses: game.guesses.length ? [...game.guesses] : guesses };
  saveGame(word, saved, st);
  return finishAttempt(word, saved, result, t(n * 2 + 1), st);
}

describe("words storage", () => {
  it("W7 progress and replay persistence", () => {
    const st = new MemoryStorage();
    const w = id(1);
    play(st, w, 1, "won", 3);
    expect(JSON.parse(st.getItem(PROGRESS_KEY)!)).toEqual({
      schemaVersion: 1,
      played: {
        "W-0001": {
          attempts: [{ result: "won", guesses: 3, startedAt: t(2), finishedAt: t(3) }],
        },
      },
    });
    expect(st.getItem(gameKey(w))).toBeNull();

    play(st, w, 2, "lost", 6);
    const entry = progress(st).played["W-0001"]!;
    expect(entry.attempts).toHaveLength(2);
    expect(entry.attempts[0]).toEqual({ result: "won", guesses: 3, startedAt: t(2), finishedAt: t(3) });
    expect(entry.attempts[1]).toMatchObject({ result: "lost", guesses: null });
    expect(st.getItem(gameKey(w))).toBeNull();
    expect(firstPlayedAt(entry)).toBe(t(3));
    expect(lastPlayedAt(entry)).toBe(t(5));

    // Progress write fails: in-progress game stays, nothing lost.
    const game = startAttempt(w, t(10), st);
    st.failWrites = true;
    const failed = finishAttempt(w, game, "won", t(11), st);
    expect(failed.saved).toBe("failed");
    st.failWrites = false;
    expect(loadGame(w, st)).toMatchObject({ kind: "ok", value: { startedAt: t(10) } });
    expect(progress(st).played["W-0001"]!.attempts).toHaveLength(2);

    // Progress written, crash before removing the game: startup drops it without duplicating.
    const done = progress(st).played["W-0001"]!.attempts[0]!;
    st.setItem(gameKey(w), JSON.stringify({ schemaVersion: 1, startedAt: done.startedAt, guesses: ["apple"] }));
    reconcile(st);
    expect(st.getItem(gameKey(w))).toBeNull();
    expect(progress(st).played["W-0001"]!.attempts).toHaveLength(2);

    // Corrupt and newer records are not overwritten.
    for (const raw of ["{not json", JSON.stringify({ schemaVersion: 2, played: {} }), JSON.stringify({ schemaVersion: 1, played: [] })]) {
      const s2 = new MemoryStorage();
      s2.setItem(PROGRESS_KEY, raw);
      const loaded: Loaded<WordsProgressV1> = loadProgress(s2);
      expect(loaded.kind).toBe("read-only");
      expect(saveProgress({ schemaVersion: 1, played: {} }, s2)).toBe("blocked");
      expect(s2.getItem(PROGRESS_KEY)).toBe(raw);
    }
  });

  it("W8 derived statistics", () => {
    const st = new MemoryStorage();
    expect(stats(progress(st))).toEqual({
      played: 0,
      winRate: 0,
      currentStreak: 0,
      maxStreak: 0,
      distribution: [0, 0, 0, 0, 0, 0],
    });
    play(st, id(1), 1, "won", 3);
    play(st, id(2), 2, "won", 4);
    play(st, id(3), 3, "lost", 6);
    play(st, id(4), 4, "won", 3);
    expect(stats(progress(st))).toEqual({
      played: 4,
      winRate: 0.75,
      currentStreak: 1,
      maxStreak: 2,
      distribution: [0, 0, 2, 1, 0, 0],
    });
    play(st, id(1), 5, "lost", 6);
    expect(stats(progress(st))).toEqual({
      played: 4,
      winRate: 0.75,
      currentStreak: 1,
      maxStreak: 2,
      distribution: [0, 0, 2, 1, 0, 0],
    });
    expect(Object.keys(JSON.parse(st.getItem(PROGRESS_KEY)!))).toEqual(["schemaVersion", "played"]);
  });

  it("W9 saved game and settings", () => {
    const st = new MemoryStorage();
    const w = id(7);
    const game = startAttempt(w, t(1), st);
    expect(JSON.parse(st.getItem(gameKey(w))!)).toEqual({ schemaVersion: 1, startedAt: t(1), guesses: [] });
    saveGame(w, { ...game, guesses: ["crane"] }, st);
    expect(JSON.parse(st.getItem(gameKey(w))!)).toEqual({ schemaVersion: 1, startedAt: t(1), guesses: ["crane"] });
    expect(loadGame(w, st)).toEqual({ kind: "ok", value: { schemaVersion: 1, startedAt: t(1), guesses: ["crane"] } });
    // Reload: starting again resumes the same attempt.
    expect(startAttempt(w, t(9), st)).toEqual({ schemaVersion: 1, startedAt: t(1), guesses: ["crane"] });

    expect(loadSettings(st)).toEqual({ kind: "empty" });
    saveSettings({ schemaVersion: 1, colorblind: true }, st);
    expect(st.getItem(SETTINGS_KEY)).toBe(JSON.stringify({ schemaVersion: 1, colorblind: true }));
    expect(loadSettings(st)).toEqual({ kind: "ok", value: { schemaVersion: 1, colorblind: true } });
  });

  it("W20 replay starts a fresh attempt", () => {
    const st = new MemoryStorage();
    const w = id(1);
    play(st, w, 1, "won", 2);
    const replay = startAttempt(w, t(20), st);
    expect(replay).toEqual({ schemaVersion: 1, startedAt: t(20), guesses: [] });
    expect(replay.startedAt).not.toBe(t(2));
    expect(JSON.parse(st.getItem(gameKey(w))!)).toEqual(replay);
    const again = startAttempt(w, t(30), st);
    expect(again).toEqual(replay);
    expect([...st.data.keys()].filter((k) => k.startsWith("words:game:"))).toEqual([gameKey(w)]);
  });

  it("W22 append completed attempts", () => {
    const st = new MemoryStorage();
    const w = id(1);
    play(st, w, 1, "won", 3);
    expect(st.getItem(gameKey(w))).toBeNull();
    play(st, w, 2, "lost", 6);
    expect(st.getItem(gameKey(w))).toBeNull();
    play(st, w, 3, "won", 5);
    expect(st.getItem(gameKey(w))).toBeNull();
    expect(progress(st).played["W-0001"]!.attempts).toEqual([
      { result: "won", guesses: 3, startedAt: t(2), finishedAt: t(3) },
      { result: "lost", guesses: null, startedAt: t(4), finishedAt: t(5) },
      { result: "won", guesses: 5, startedAt: t(6), finishedAt: t(7) },
    ]);
  });

  it("W23 replays do not change statistics", () => {
    const base = () => {
      const st = new MemoryStorage();
      play(st, id(1), 1, "won", 3);
      play(st, id(2), 2, "lost", 6);
      return st;
    };
    const expected = {
      played: 2,
      winRate: 0.5,
      currentStreak: 0,
      maxStreak: 1,
      distribution: [0, 0, 1, 0, 0, 0],
    };
    const a = base();
    play(a, id(1), 3, "won", 2);
    play(a, id(2), 4, "lost", 6);
    const b = base();
    play(b, id(1), 3, "lost", 6);
    play(b, id(2), 4, "won", 4);
    for (const st of [base(), a, b]) {
      const p = progress(st);
      expect(stats(p)).toEqual(expected);
      expect(p.played["W-0001"]!.attempts[0]!.result).toBe("won");
      expect(p.played["W-0002"]!.attempts[0]!.result).toBe("lost");
      for (const e of Object.values(p.played)) {
        expect(e).not.toHaveProperty("firstPlayedAt");
        expect(e).not.toHaveProperty("lastPlayedAt");
      }
    }
    expect(solvedOnReplay(progress(b).played["W-0002"]!)).toBe(true);
    expect(solvedOnReplay(progress(a).played["W-0002"]!)).toBe(false);
  });

  it("W26 normalize attempt labels", () => {
    expect(normalizeLabel("   <b>Cam</b>XYZ   ")).toBe("<b>Cam</b>XY");
    expect(normalizeLabel("   ")).toBeUndefined();
    const st = new MemoryStorage();
    play(st, id(1), 1, "won", 3);
    let p = setLabel(progress(st), id(1), 0, "   <b>Cam</b>XYZ   ");
    expect(p.played["W-0001"]!.attempts[0]!.label).toBe("<b>Cam</b>XY");
    p = setLabel(p, id(1), 0, "  ");
    expect(p.played["W-0001"]!.attempts[0]).not.toHaveProperty("label");
  });

  it("W27 cap attempt history", () => {
    const st = new MemoryStorage();
    const w = id(1);
    for (let n = 1; n <= 51; n++) play(st, w, n, "won", 3);
    let attempts = progress(st).played["W-0001"]!.attempts;
    expect(attempts).toHaveLength(50);
    expect(attempts.map((a) => a.startedAt)).toEqual([1, ...Array.from({ length: 49 }, (_, i) => i + 3)].map((n) => t(n * 2)));
    play(st, w, 52, "lost", 6);
    attempts = progress(st).played["W-0001"]!.attempts;
    expect(attempts).toHaveLength(50);
    expect(attempts.map((a) => a.startedAt)).toEqual([1, ...Array.from({ length: 49 }, (_, i) => i + 4)].map((n) => t(n * 2)));
    expect(attempts[49]!.result).toBe("lost");
  });
});
