import type { AnswerEntry, Word, WordBank, WordId, WordsProgressV1 } from "./types";
import { parseWord, wordText } from "./types";

const ID_FORMAT = /^W-(?:[0-9]{4}|[1-9][0-9]{4,})$/;

export function formatWordId(n: number): string {
  return `W-${String(n).padStart(4, "0")}`;
}

export const idNumber = (id: string): number => Number(id.slice(2));

/** Validates the committed lists. Answer i (0-based) must carry id W-(i+1). */
export function loadBank(answersRaw: unknown, guessesRaw: unknown): WordBank {
  if (!Array.isArray(answersRaw) || !Array.isArray(guessesRaw)) throw new Error("bad word lists");
  const answers = (answersRaw as AnswerEntry[]).map((e, i) => {
    const word = parseWord(e?.word);
    if (word === null || e.id !== formatWordId(i + 1)) throw new Error(`bad answer entry ${i}`);
    return { id: e.id as WordId, word };
  });
  const guesses = new Set<string>();
  for (const g of guessesRaw) {
    if (parseWord(g) === null) throw new Error(`bad guess ${String(g)}`);
    guesses.add(g as string);
  }
  for (const a of answers) {
    if (!guesses.has(wordText(a.word))) throw new Error(`answer ${a.id} is not a guess`);
  }
  const ids = new Set<string>(answers.map((a) => a.id));
  return {
    answers,
    guesses,
    parseWordId(input: string): WordId | null {
      if (typeof input !== "string") return null;
      const id = input.trim().toUpperCase();
      return ID_FORMAT.test(id) && ids.has(id) ? (id as WordId) : null;
    },
  };
}

export function answerOf(bank: WordBank, id: WordId): Word {
  const a = bank.answers[idNumber(id) - 1];
  if (!a || a.id !== id) throw new Error(`unknown word ${id}`);
  return a.word;
}

export function lastPlayedAt(progress: WordsProgressV1, id: string): string | null {
  const attempts = progress.played[id]?.attempts;
  return attempts ? attempts[attempts.length - 1]!.finishedAt : null;
}

/**
 * Uniform random among answers never completed, else the least recently played
 * (ties: lowest id). Excludes `current` when another word exists.
 */
export function nextWord(
  bank: WordBank,
  progress: WordsProgressV1,
  current: WordId | null,
  random: () => number = Math.random,
): WordId {
  const ids = bank.answers.map((a) => a.id);
  const others = ids.filter((id) => id !== current);
  const pool = others.length > 0 ? others : ids;
  const fresh = pool.filter((id) => progress.played[id] === undefined);
  if (fresh.length > 0) return fresh[Math.min(fresh.length - 1, Math.floor(random() * fresh.length))]!;
  let best = pool[0]!;
  for (const id of pool) {
    const a = lastPlayedAt(progress, id) ?? "";
    const b = lastPlayedAt(progress, best) ?? "";
    if (a < b || (a === b && idNumber(id) < idNumber(best))) best = id;
  }
  return best;
}
