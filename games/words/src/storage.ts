// localStorage persistence. Every key is `words:<name>`.
import type {
  Attempt,
  GuessCount,
  PlayedEntry,
  WordId,
  WordsGameV1,
  WordsProgressV1,
  WordsSettingsV1,
} from "./types";
import { parseWord } from "./types";

export const PROGRESS_KEY = "words:progress";
export const SETTINGS_KEY = "words:settings";
export const GAME_PREFIX = "words:game:";
export const gameKey = (id: WordId): string => `${GAME_PREFIX}${id}`;

export const MAX_ATTEMPTS = 50;
export const EMPTY_PROGRESS: WordsProgressV1 = { schemaVersion: 1, played: {} };
export const DEFAULT_SETTINGS: WordsSettingsV1 = { schemaVersion: 1, colorblind: false };

export type Loaded<T> =
  | { readonly kind: "empty" }
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "read-only"; readonly reason: "newer" | "corrupt"; readonly raw: string };

export type SaveResult = "saved" | "failed" | "blocked";

function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const blockedByStorage = new WeakMap<Storage, Set<string>>();
function blocked(storage: Storage): Set<string> {
  let s = blockedByStorage.get(storage);
  if (!s) blockedByStorage.set(storage, (s = new Set()));
  return s;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ID = /^W-(?:[0-9]{4}|[1-9][0-9]{4,})$/;

/** undefined: fine; otherwise the read-only reason. */
function versionProblem(raw: Record<string, unknown>): "newer" | "corrupt" | undefined {
  const v = raw["schemaVersion"];
  if (v === 1) return undefined;
  return typeof v === "number" && Number.isInteger(v) && v > 1 ? "newer" : "corrupt";
}

function parseAttempt(v: unknown): Attempt | null {
  if (!isObj(v)) return null;
  const result = v["result"];
  const guesses = v["guesses"];
  const startedAt = v["startedAt"];
  const finishedAt = v["finishedAt"];
  const label = v["label"];
  if (typeof startedAt !== "string" || typeof finishedAt !== "string") return null;
  if (label !== undefined && typeof label !== "string") return null;
  const withLabel = label === undefined ? {} : { label };
  if (result === "lost" && guesses === null) return { result, guesses, startedAt, finishedAt, ...withLabel };
  if (result === "won" && typeof guesses === "number" && Number.isInteger(guesses) && guesses >= 1 && guesses <= 6) {
    return { result, guesses: guesses as GuessCount, startedAt, finishedAt, ...withLabel };
  }
  return null;
}

export function parseProgress(raw: unknown): Loaded<WordsProgressV1> {
  const bad = (reason: "newer" | "corrupt"): Loaded<never> => ({ kind: "read-only", reason, raw: JSON.stringify(raw) ?? "" });
  if (!isObj(raw)) return bad("corrupt");
  const vp = versionProblem(raw);
  if (vp) return bad(vp);
  const playedRaw = raw["played"];
  if (!isObj(playedRaw)) return bad("corrupt");
  const played: Record<string, PlayedEntry> = {};
  for (const [id, e] of Object.entries(playedRaw)) {
    if (!ID.test(id) || !isObj(e) || !Array.isArray(e["attempts"]) || e["attempts"].length === 0) return bad("corrupt");
    const attempts: Attempt[] = [];
    for (const a of e["attempts"]) {
      const p = parseAttempt(a);
      if (p === null) return bad("corrupt");
      attempts.push(p);
    }
    played[id] = { attempts: attempts as [Attempt, ...Attempt[]] };
  }
  return { kind: "ok", value: { schemaVersion: 1, played } };
}

export function parseGame(raw: unknown): Loaded<WordsGameV1> {
  const bad = (reason: "newer" | "corrupt"): Loaded<never> => ({ kind: "read-only", reason, raw: JSON.stringify(raw) ?? "" });
  if (!isObj(raw)) return bad("corrupt");
  const vp = versionProblem(raw);
  if (vp) return bad(vp);
  const guesses = raw["guesses"];
  if (typeof raw["startedAt"] !== "string" || !Array.isArray(guesses) || guesses.length > 6) return bad("corrupt");
  if (!guesses.every((g) => parseWord(g) !== null)) return bad("corrupt");
  return { kind: "ok", value: { schemaVersion: 1, startedAt: raw["startedAt"], guesses: guesses as string[] } };
}

export function parseSettings(raw: unknown): Loaded<WordsSettingsV1> {
  const bad = (reason: "newer" | "corrupt"): Loaded<never> => ({ kind: "read-only", reason, raw: JSON.stringify(raw) ?? "" });
  if (!isObj(raw)) return bad("corrupt");
  const vp = versionProblem(raw);
  if (vp) return bad(vp);
  if (typeof raw["colorblind"] !== "boolean") return bad("corrupt");
  return { kind: "ok", value: { schemaVersion: 1, colorblind: raw["colorblind"] } };
}

function read<T>(storage: Storage | null, key: string, parse: (raw: unknown) => Loaded<T>): Loaded<T> {
  if (storage === null) return { kind: "empty" };
  let text: string | null;
  try {
    text = storage.getItem(key);
  } catch {
    return { kind: "empty" };
  }
  if (text === null) return { kind: "empty" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    blocked(storage).add(key);
    return { kind: "read-only", reason: "corrupt", raw: text };
  }
  const res = parse(parsed);
  if (res.kind === "read-only") blocked(storage).add(key);
  return res;
}

function write(storage: Storage | null, key: string, value: unknown): SaveResult {
  if (storage === null) return "failed";
  if (blocked(storage).has(key)) return "blocked";
  try {
    storage.setItem(key, JSON.stringify(value));
    return "saved";
  } catch {
    return "failed";
  }
}

function remove(storage: Storage | null, key: string): void {
  if (storage === null || blocked(storage).has(key)) return;
  try {
    storage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export const loadProgress = (storage: Storage | null = defaultStorage()): Loaded<WordsProgressV1> =>
  read(storage, PROGRESS_KEY, parseProgress);
export const saveProgress = (p: WordsProgressV1, storage: Storage | null = defaultStorage()): SaveResult =>
  write(storage, PROGRESS_KEY, p);
export const loadGame = (id: WordId, storage: Storage | null = defaultStorage()): Loaded<WordsGameV1> =>
  read(storage, gameKey(id), parseGame);
export const saveGame = (id: WordId, g: WordsGameV1, storage: Storage | null = defaultStorage()): SaveResult =>
  write(storage, gameKey(id), g);
export const loadSettings = (storage: Storage | null = defaultStorage()): Loaded<WordsSettingsV1> =>
  read(storage, SETTINGS_KEY, parseSettings);
export const saveSettings = (s: WordsSettingsV1, storage: Storage | null = defaultStorage()): SaveResult =>
  write(storage, SETTINGS_KEY, s);

export function progressOf(loaded: Loaded<WordsProgressV1>): WordsProgressV1 {
  return loaded.kind === "ok" ? loaded.value : EMPTY_PROGRESS;
}

/** Starts an attempt, or returns the one already in progress for this word. */
export function startAttempt(id: WordId, startedAt: string, storage: Storage | null = defaultStorage()): WordsGameV1 {
  const existing = loadGame(id, storage);
  if (existing.kind === "ok") return existing.value;
  const game: WordsGameV1 = { schemaVersion: 1, startedAt, guesses: [] };
  if (existing.kind === "empty") saveGame(id, game, storage);
  return game;
}

function cap(attempts: readonly Attempt[]): [Attempt, ...Attempt[]] {
  const kept = attempts.length > MAX_ATTEMPTS ? [attempts[0]!, ...attempts.slice(attempts.length - (MAX_ATTEMPTS - 1))] : attempts;
  return kept as [Attempt, ...Attempt[]];
}

/**
 * Appends the finished attempt to progress, then removes the in-progress game.
 * If progress cannot be written, the in-progress game stays so completion can be retried.
 */
export function finishAttempt(
  id: WordId,
  game: WordsGameV1,
  result: "won" | "lost",
  finishedAt: string,
  storage: Storage | null = defaultStorage(),
): { readonly progress: WordsProgressV1; readonly saved: SaveResult } {
  const loaded = loadProgress(storage);
  const progress = progressOf(loaded);
  const attempt: Attempt = {
    result,
    guesses: result === "won" ? (game.guesses.length as GuessCount) : null,
    startedAt: game.startedAt,
    finishedAt,
  };
  const prev = progress.played[id]?.attempts ?? [];
  const next: WordsProgressV1 = {
    schemaVersion: 1,
    played: { ...progress.played, [id]: { attempts: cap([...prev, attempt]) } },
  };
  if (loaded.kind === "read-only") return { progress, saved: "blocked" };
  const saved = saveProgress(next, storage);
  if (saved !== "saved") return { progress, saved };
  remove(storage, gameKey(id));
  return { progress: next, saved };
}

/** Removes in-progress games already recorded in progress (same startedAt). */
export function reconcile(storage: Storage | null = defaultStorage()): void {
  if (storage === null) return;
  const progress = progressOf(loadProgress(storage));
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k !== null && k.startsWith(GAME_PREFIX)) keys.push(k);
  }
  for (const k of keys) {
    const id = k.slice(GAME_PREFIX.length) as WordId;
    const game = loadGame(id, storage);
    if (game.kind !== "ok") continue;
    const attempts = progress.played[id]?.attempts ?? [];
    if (attempts.some((a) => a.startedAt === game.value.startedAt)) remove(storage, k);
  }
}

/** Trim, keep at most 12 characters; empty means no label. */
export function normalizeLabel(input: string): string | undefined {
  const t = input.trim().slice(0, 12);
  return t === "" ? undefined : t;
}

export function setLabel(
  progress: WordsProgressV1,
  id: WordId,
  index: number,
  input: string,
): WordsProgressV1 {
  const entry = progress.played[id];
  const target = entry?.attempts[index];
  if (!entry || !target) return progress;
  const label = normalizeLabel(input);
  const { label: _old, ...rest } = target;
  const updated: Attempt = label === undefined ? rest : { ...rest, label };
  const attempts = entry.attempts.map((a, i) => (i === index ? updated : a)) as [Attempt, ...Attempt[]];
  return { schemaVersion: 1, played: { ...progress.played, [id]: { attempts } } };
}

export const firstPlayedAt = (e: PlayedEntry): string => e.attempts[0].finishedAt;
export const lastPlayedAt = (e: PlayedEntry): string => e.attempts[e.attempts.length - 1]!.finishedAt;

export interface WordsStats {
  readonly played: number;
  readonly winRate: number;
  readonly currentStreak: number;
  readonly maxStreak: number;
  readonly distribution: readonly [number, number, number, number, number, number];
}

/** Derived from first attempts only. */
export function stats(progress: WordsProgressV1): WordsStats {
  const first = Object.entries(progress.played)
    .map(([id, e]) => ({ id, at: e.attempts[0].finishedAt, a: e.attempts[0] }))
    .sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : Number(x.id.slice(2)) - Number(y.id.slice(2))));
  const distribution: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  let wins = 0;
  let run = 0;
  let maxStreak = 0;
  for (const { a } of first) {
    if (a.result === "won" && a.guesses !== null) {
      wins++;
      run++;
      maxStreak = Math.max(maxStreak, run);
      distribution[a.guesses - 1]!++;
    } else {
      run = 0;
    }
  }
  return {
    played: first.length,
    winRate: first.length === 0 ? 0 : wins / first.length,
    currentStreak: run,
    maxStreak,
    distribution,
  };
}

export const solvedOnReplay = (e: PlayedEntry): boolean =>
  e.attempts[0].result === "lost" && e.attempts.slice(1).some((a) => a.result === "won");
