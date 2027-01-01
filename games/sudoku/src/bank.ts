// The committed puzzle bank, loaded once with the page (no lazy fetching).
import bankJson from "./puzzles.json";
import type { GivenString, Level, Puzzle, PuzzleId, Technique } from "./types";
import { parseGivenString, parseLevel, parsePuzzleIdFormat } from "./types";

export const LEVELS: readonly Level[] = ["beginner", "easy", "medium", "hard", "expert"];
export const LEVEL_LETTER: Readonly<Record<Level, string>> = {
  beginner: "B",
  easy: "E",
  medium: "M",
  hard: "H",
  expert: "X",
};
export const LEVEL_LABEL: Readonly<Record<Level, string>> = {
  beginner: "Beginner",
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
  expert: "Expert",
};

interface RawPuzzle {
  id: string;
  level: string;
  givens: string;
  techniques: string[];
}

function load(raw: readonly RawPuzzle[]): Puzzle[] {
  const out: Puzzle[] = [];
  for (const r of raw) {
    const id = parsePuzzleIdFormat(r.id);
    const level = parseLevel(r.level);
    const givens: GivenString | null = parseGivenString(r.givens);
    if (id === null || level === null || givens === null) throw new Error(`bad bank entry ${r.id}`);
    out.push({ id, level, givens, techniques: r.techniques as Technique[] });
  }
  return out;
}

export const BANK: readonly Puzzle[] = load(bankJson as RawPuzzle[]);

const BY_ID: ReadonlyMap<string, Puzzle> = new Map(BANK.map((p) => [p.id as string, p]));

export const BY_LEVEL: Readonly<Record<Level, readonly Puzzle[]>> = {
  beginner: BANK.filter((p) => p.level === "beginner"),
  easy: BANK.filter((p) => p.level === "easy"),
  medium: BANK.filter((p) => p.level === "medium"),
  hard: BANK.filter((p) => p.level === "hard"),
  expert: BANK.filter((p) => p.level === "expert"),
};

/**
 * The only way in from the URL or from text input: trims, uppercases, matches
 * `^[BEMHX]-\d{4}$` and requires the id to exist in the bank.
 */
export function parsePuzzleId(input: string): PuzzleId | null {
  if (typeof input !== "string") return null;
  const id = parsePuzzleIdFormat(input.trim().toUpperCase());
  return id !== null && BY_ID.has(id) ? id : null;
}

export function getPuzzle(id: PuzzleId): Puzzle {
  const p = BY_ID.get(id);
  if (!p) throw new Error(`unknown puzzle ${id}`);
  return p;
}
