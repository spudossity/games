import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { answerOf, lastPlayedAt, loadBank, nextWord } from "../src/bank";
import type { Attempt, WordId, WordsProgressV1 } from "../src/types";

const root = path.resolve(import.meta.dirname, "..");
const readJson = (p: string): unknown => JSON.parse(readFileSync(path.join(root, p), "utf8"));
const answers = readJson("src/answers.json") as { id: string; word: string }[];
const guesses = readJson("src/guesses.json") as string[];
const snapshot = readJson("tests/words.snapshot.json") as Record<string, string>;
const bank = loadBank(answers, guesses);
const FIVE = /^[a-z]{5}$/;

describe("words bank", () => {
  it("W1 word lists and licenses", () => {
    expect(answers).toHaveLength(3013);
    expect(new Set(answers.map((a) => a.word)).size).toBe(3013);
    expect(guesses).toHaveLength(8666);
    expect(new Set(guesses).size).toBe(8666);
    expect([...guesses].sort()).toEqual(guesses);
    for (const a of answers) expect(a.word).toMatch(FIVE);
    for (const g of guesses) expect(g).toMatch(FIVE);
    const guessSet = new Set(guesses);
    for (const a of answers) expect(guessSet.has(a.word)).toBe(true);
    const words = new Set(answers.map((a) => a.word));
    const deny = readFileSync(path.join(root, "scripts/deny.txt"), "utf8").split(/\s+/).filter(Boolean);
    expect(deny.length).toBeGreaterThan(0);
    for (const d of deny) expect(words.has(d)).toBe(false);
    expect(words.has("books")).toBe(false);
    expect(words.has("boxes")).toBe(false);
    for (const w of ["focus", "dress", "apple"]) expect(words.has(w)).toBe(true);
    const licenses = readFileSync(path.join(root, "public/licenses.txt"), "utf8");
    expect(licenses).toContain("provided that the above copyright notice appears in all copies");
    expect(licenses).toContain("released into the Public Domain");
    expect(licenses).toContain("ENABLE");
    const gen = readFileSync(path.join(root, "scripts/generate.py"), "utf8");
    expect(gen).toContain("5587667caa20c4891390c2d42dbb4d5c4c3f41bee77af1457ece3ba23fb859cc");
    expect(gen).toContain("3f16130220645692ed49c7134e24a18504c2ca55b3c012f7290e3e77c63b1a89");
    expect(gen).toContain("scowl-2020.12.07");
    expect(gen).toContain("233d25a56b9ac8bef906916ccf091a976995cce0");

    // Same committed inputs regenerate byte-identical output, twice.
    const outputs = ["src/answers.json", "src/guesses.json", "tests/words.snapshot.json", "public/licenses.txt"];
    const run = () => {
      const tmp = mkdtempSync(path.join(tmpdir(), "words-gen-"));
      cpSync(root, path.join(tmp, "words"), { recursive: true });
      const r = spawnSync("python3", [path.join(tmp, "words/scripts/generate.py")], { encoding: "utf8" });
      if (r.status !== 0) throw new Error(r.stderr);
      expect(r.status, r.stderr).toBe(0);
      const out = outputs.map((f) => readFileSync(path.join(tmp, "words", f), "utf8"));
      rmSync(tmp, { recursive: true, force: true });
      return out;
    };
    const a = run();
    const b = run();
    expect(a).toEqual(b);
    expect(a).toEqual(outputs.map((f) => readFileSync(path.join(root, f), "utf8")));
  });

  it("W2 word ids are append-only", () => {
    answers.forEach((a, i) => expect(a.id).toBe(`W-${String(i + 1).padStart(4, "0")}`));
    const words = answers.map((a) => a.word);
    expect(words).not.toEqual([...words].sort());
    expect(Object.keys(snapshot)).toHaveLength(answers.length);
    for (const a of answers) expect(snapshot[a.id]).toBe(a.word);
    for (const [id, w] of Object.entries(snapshot)) expect(answers.find((a) => a.id === id)?.word).toBe(w);

    // Regenerating keeps existing ids and appends new words after the last id.
    const tmp = mkdtempSync(path.join(tmpdir(), "words-append-"));
    const copy = path.join(tmp, "words");
    cpSync(root, copy, { recursive: true });
    const short = answers.slice(0, answers.length - 3);
    writeFileSync(path.join(copy, "src/answers.json"), JSON.stringify(short));
    writeFileSync(
      path.join(copy, "tests/words.snapshot.json"),
      JSON.stringify(Object.fromEntries(short.map((a) => [a.id, a.word]))),
    );
    const r = spawnSync("python3", [path.join(copy, "scripts/generate.py")], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    {
      expect(r.status, r.stderr).toBe(0);
      const after = JSON.parse(readFileSync(path.join(copy, "src/answers.json"), "utf8")) as typeof answers;
      expect(after.slice(0, short.length)).toEqual(short);
      expect(after).toHaveLength(answers.length);
      expect(new Set(after.map((a) => a.word))).toEqual(new Set(words));
      const snapAfter = JSON.parse(readFileSync(path.join(copy, "tests/words.snapshot.json"), "utf8")) as Record<string, string>;
      for (const a of short) expect(snapAfter[a.id]).toBe(a.word);

      // A changed snapshot word is a violation.
      writeFileSync(path.join(copy, "src/answers.json"), JSON.stringify(short));
      writeFileSync(
        path.join(copy, "tests/words.snapshot.json"),
        JSON.stringify({ ...Object.fromEntries(short.map((a) => [a.id, a.word])), "W-0001": "zzzzz" }),
      );
      const bad = spawnSync("python3", [path.join(copy, "scripts/generate.py")], { encoding: "utf8" });
      expect(bad.status).not.toBe(0);
      expect(bad.stderr).toContain("snapshot violation");
    }
    rmSync(tmp, { recursive: true, force: true });
  });

  it("W3 parse word ids", () => {
    expect(bank.parseWordId("  w-0001  ")).toBe("W-0001");
    expect(bank.parseWordId("W-3013")).toBe("W-3013");
    for (const bad of ["", "W-1", "W-0000", "W-00001", "W-3014", "X-0001", "W-00A1", "W-0001x"]) {
      expect(bank.parseWordId(bad), bad).toBeNull();
    }
  });

  it("W6 next word selection", () => {
    const won = (finishedAt: string): Attempt => ({ result: "won", guesses: 3, startedAt: finishedAt, finishedAt });
    const progress = (played: Record<string, string>): WordsProgressV1 => ({
      schemaVersion: 1,
      played: Object.fromEntries(Object.entries(played).map(([id, at]) => [id, { attempts: [won(at)] }])),
    });
    const id = (n: number) => `W-${String(n).padStart(4, "0")}` as WordId;
    const small = loadBank(answers.slice(0, 4), guesses);

    // Unplayed only: completed W-0001 and W-0003 leave W-0002 and W-0004.
    const p1 = progress({ "W-0001": "2027-01-01T00:00:00Z", "W-0003": "2027-01-01T01:00:00Z" });
    expect(nextWord(small, p1, null, () => 0)).toBe("W-0002");
    expect(nextWord(small, p1, null, () => 0.99)).toBe("W-0004");
    // Current word excluded when another unplayed exists.
    expect(nextWord(small, p1, id(2), () => 0)).toBe("W-0004");
    expect(nextWord(small, p1, id(2), () => 0.99)).toBe("W-0004");

    // All completed: earliest lastPlayedAt, ties by lowest id, excluding current.
    const all = progress({
      "W-0001": "2027-01-02T00:00:00Z",
      "W-0002": "2027-01-01T00:00:00Z",
      "W-0003": "2027-01-01T00:00:00Z",
      "W-0004": "2027-01-03T00:00:00Z",
    });
    expect(nextWord(small, all, null, () => 0)).toBe("W-0002");
    expect(nextWord(small, all, id(2), () => 0)).toBe("W-0003");
    expect(lastPlayedAt(all, "W-0004")).toBe("2027-01-03T00:00:00Z");
    expect(answerOf(bank, id(1))).toEqual([...answers[0]!.word]);
  });
});
