import type { GameState, Letter, Mark, Marks, SubmitResult, Word } from "./types";
import { parseWord } from "./types";

export const MAX_GUESSES = 6;

export function score(guess: Word, answer: Word): Marks {
  const marks: Mark[] = ["absent", "absent", "absent", "absent", "absent"];
  const left = new Map<Letter, number>();
  for (let i = 0; i < 5; i++) {
    if (guess[i] === answer[i]) marks[i] = "correct";
    else left.set(answer[i]!, (left.get(answer[i]!) ?? 0) + 1);
  }
  for (let i = 0; i < 5; i++) {
    if (marks[i] === "correct") continue;
    const n = left.get(guess[i]!) ?? 0;
    if (n > 0) {
      marks[i] = "present";
      left.set(guess[i]!, n - 1);
    }
  }
  return marks as unknown as Marks;
}

export const newGame = (): GameState => ({ status: "playing", guesses: [] });

export function submit(state: GameState, input: string, answer: Word, valid: ReadonlySet<string>): SubmitResult {
  if (state.status !== "playing") return { ok: false, state, reason: "finished" };
  if (typeof input !== "string" || input.length < 5) return { ok: false, state, reason: "too-short" };
  const word = parseWord(input);
  if (word === null || !valid.has(input)) return { ok: false, state, reason: "invalid" };
  const guesses = [...state.guesses, word];
  if (input === answer.join("")) return { ok: true, state: { status: "won", guesses } };
  if (guesses.length >= MAX_GUESSES) return { ok: true, state: { status: "lost", guesses } };
  return { ok: true, state: { status: "playing", guesses } };
}
