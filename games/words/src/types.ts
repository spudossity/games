export type Letter =
  | "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j" | "k" | "l" | "m"
  | "n" | "o" | "p" | "q" | "r" | "s" | "t" | "u" | "v" | "w" | "x" | "y" | "z";
export type Word = readonly [Letter, Letter, Letter, Letter, Letter];
export type Mark = "correct" | "present" | "absent";
export type Marks = readonly [Mark, Mark, Mark, Mark, Mark];
export type WordId = string & { readonly __brand: "WordId" };

export interface AnswerEntry {
  readonly id: string;
  readonly word: string;
}

export interface WordBank {
  readonly answers: readonly { readonly id: WordId; readonly word: Word }[];
  readonly guesses: ReadonlySet<string>;
  parseWordId(input: string): WordId | null;
}

export type GameState =
  | { readonly status: "playing"; readonly guesses: readonly Word[] }
  | { readonly status: "won" | "lost"; readonly guesses: readonly Word[] };

export type SubmitResult =
  | { readonly ok: true; readonly state: GameState }
  | { readonly ok: false; readonly state: GameState; readonly reason: "too-short" | "invalid" | "finished" };

export type GuessCount = 1 | 2 | 3 | 4 | 5 | 6;

export type Attempt = {
  readonly result: "won" | "lost";
  readonly guesses: GuessCount | null;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly label?: string;
};

export interface PlayedEntry {
  readonly attempts: readonly [Attempt, ...Attempt[]];
}

export interface WordsProgressV1 {
  readonly schemaVersion: 1;
  readonly played: Readonly<Record<string, PlayedEntry>>;
}

export interface WordsGameV1 {
  readonly schemaVersion: 1;
  readonly startedAt: string;
  readonly guesses: readonly string[];
}

export interface WordsSettingsV1 {
  readonly schemaVersion: 1;
  readonly colorblind: boolean;
}

const WORD = /^[a-z]{5}$/;

export function parseWord(input: unknown): Word | null {
  if (typeof input !== "string" || !WORD.test(input)) return null;
  return [...input] as unknown as Word;
}

export const wordText = (w: Word): string => w.join("");
