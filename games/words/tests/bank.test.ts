import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { answerOf, lastPlayedAt, loadBank, nextWord } from "../src/bank";
import type { Attempt, WordId, WordsProgressV1 } from "../src/types";

const root = path.resolve(import.meta.dirname, "..");
const readJson = (p: string): unknown => JSON.parse(readFileSync(path.join(root, p), "utf8"));
type Entry = { id: string; word: string };
const answers = readJson("src/answers.json") as Entry[];
const guesses = readJson("src/guesses.json") as string[];
const snapshot = readJson("tests/words.snapshot.json") as Record<string, string>;
const bank = loadBank(answers, guesses);
const FIVE = /^[a-z]{5}$/;

const runner = String.raw`import runpy, sys, urllib.request
def offline(*args, **kwargs):
    raise RuntimeError("network disabled in test")
urllib.request.urlopen = offline
script, scowl_pin, enable_pin, scowl, enable = sys.argv[1:]
g = runpy.run_path(script, run_name="generate")["main"].__globals__
if scowl_pin != "-":
    g["SCOWL_SHA256"], g["ENABLE_SHA256"] = scowl_pin, enable_pin
g["main"]([scowl, enable])
`;
const packer = String.raw`import os, sys, tarfile
with tarfile.open(sys.argv[2], "w:gz") as tar:
    tar.add(sys.argv[1], arcname=os.path.basename(sys.argv[1]))
`;

const temps: string[] = [];
afterEach(() => {
  for (const t of temps.splice(0)) rmSync(t, { recursive: true, force: true });
});

const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const outputs = ["src/answers.json", "src/guesses.json", "tests/words.snapshot.json", "public/licenses.txt"];

function fixture() {
  const tmp = mkdtempSync(path.join(tmpdir(), "words-gen-"));
  temps.push(tmp);
  const words = path.join(tmp, "words");
  mkdirSync(path.join(words, "scripts"), { recursive: true });
  for (const f of ["generate.py", "deny.txt"]) cpSync(path.join(root, "scripts", f), path.join(words, "scripts", f));
  const sources = path.join(tmp, "sources");
  cpSync(path.join(root, "scripts", "fixtures"), sources, { recursive: true });
  const tree = path.join(sources, "scowl-2020.12.07");
  const scowl = path.join(tmp, "scowl.tar.gz");
  const enable = path.join(sources, "enable1.txt");

  const read = (f: string): string => readFileSync(path.join(words, f), "utf8");
  const run = (overridePins = true) => {
    const packed = spawnSync("python3", ["-c", packer, tree, scowl], { encoding: "utf8" });
    expect(packed.status, packed.stderr).toBe(0);
    const pins = overridePins ? [sha(scowl), sha(enable)] : ["-", "-"];
    return spawnSync("python3", ["-B", "-c", runner, path.join(words, "scripts", "generate.py"), ...pins, scowl, enable], {
      encoding: "utf8",
    });
  };
  const generate = () => {
    const r = run();
    expect(r.status, r.stderr).toBe(0);
    return outputs.map(read);
  };
  return { words, tree, scowl, enable, read, run, generate };
}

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
    expect(Object.fromEntries(answers.map((a) => [a.id, a.word]))).toEqual(snapshot);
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

    const first = fixture();
    const a = first.generate();
    const b = fixture().generate();
    expect(a).toEqual(b);
    expect(first.generate()).toEqual(a);

    const expected = ["apple", "color", "crane", "dress", "focus", "stone"];
    const generated = JSON.parse(a[0]!) as Entry[];
    expect(generated.map((e) => e.word).sort()).toEqual(expected);
    expect(JSON.parse(a[1]!)).toEqual([...expected, "zebra"].sort());
    expect(JSON.parse(a[2]!)).toEqual(Object.fromEntries(generated.map((e) => [e.id, e.word])));
    expect(a[3]).toContain("Fixture SCOWL copyright notice.");
    expect(a[3]).toContain("released into the Public Domain");

    // The generator's own pins reject the fixtures, and a mismatch writes nothing.
    const mismatch = fixture();
    const r = mismatch.run(false);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("sha256 mismatch");
    for (const f of outputs) expect(existsSync(path.join(mismatch.words, f))).toBe(false);

    // A mismatched ENABLE file leaves existing output unchanged.
    const enableRunner =
      "import sys, urllib.request; sys.path.insert(0, sys.argv[1]); import generate; " +
      "generate.SCOWL_SHA256 = sys.argv[2]; urllib.request.urlopen = None; generate.main(sys.argv[3:])";
    const e = spawnSync(
      "python3",
      ["-B", "-c", enableRunner, path.join(first.words, "scripts"), sha(first.scowl), first.scowl, first.enable],
      { encoding: "utf8" },
    );
    expect(e.status).toBe(1);
    expect(e.stderr).toContain("sha256 mismatch for https://raw.githubusercontent.com/");
    expect(outputs.map(first.read)).toEqual(a);
  });

  it("W2 word ids are append-only", () => {
    answers.forEach((a, i) => expect(a.id).toBe("W-" + String(i + 1).padStart(4, "0")));
    const words = answers.map((a) => a.word);
    expect(words).not.toEqual([...words].sort());
    expect(Object.keys(snapshot)).toHaveLength(answers.length);
    expect(Object.fromEntries(answers.map((a) => [a.id, a.word]))).toEqual(snapshot);

    const f = fixture();
    f.generate();
    const before = JSON.parse(f.read("src/answers.json")) as Entry[];
    const snapBefore = f.read("tests/words.snapshot.json");

    // A later run: add new words, deny one existing answer, drop another from the source.
    appendFileSync(path.join(f.words, "scripts", "deny.txt"), "apple\nzebra\n");
    const src = path.join(f.tree, "final", "english-words.20");
    writeFileSync(src, readFileSync(src, "utf8").replace("crane\n", "") + "zebra\nplane\nmusic\n");
    appendFileSync(path.join(f.tree, "final", "american-words.50"), "lemon\n");

    f.generate();
    const after = JSON.parse(f.read("src/answers.json")) as Entry[];
    expect(after.slice(0, before.length)).toEqual(before);
    const added = after.slice(before.length);
    expect(added.map((e) => e.word).sort()).toEqual(["lemon", "music", "plane"]);
    expect(added.map((e) => e.id)).toEqual(added.map((_, i) => "W-" + String(before.length + i + 1).padStart(4, "0")));

    const snapAfterText = f.read("tests/words.snapshot.json");
    expect(snapAfterText.startsWith(snapBefore.slice(0, -1) + ",")).toBe(true);
    expect(Object.entries(JSON.parse(snapAfterText) as Record<string, string>)).toEqual(after.map((e) => [e.id, e.word]));
    expect(JSON.parse(f.read("src/guesses.json"))).toEqual([...new Set([...after.map((e) => e.word), "zebra"])].sort());

    // New answers are sorted and shuffled with the same seed, independent of source order.
    const g = fixture();
    g.generate();
    appendFileSync(path.join(g.tree, "final", "english-words.20"), "lemon\nmusic\nplane\n");
    g.generate();
    expect((JSON.parse(g.read("src/answers.json")) as Entry[]).slice(before.length)).toEqual(added);

    // A changed or removed answer is reported and nothing is written.
    for (const broken of [
      after.map((e, i) => (i === 0 ? { ...e, word: "zzzzz" } : e)),
      after.slice(0, -1),
    ]) {
      writeFileSync(path.join(f.words, "src", "answers.json"), JSON.stringify(broken));
      const state = outputs.map(f.read);
      const bad = f.run();
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("snapshot violation");
      expect(outputs.map(f.read)).toEqual(state);
    }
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
