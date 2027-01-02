import { answerOf, nextWord } from "./bank";
import { MAX_GUESSES, newGame, score, submit } from "./game";
import {
  DEFAULT_SETTINGS,
  finishAttempt,
  loadGame,
  loadProgress,
  loadSettings,
  progressOf,
  reconcile,
  saveGame,
  saveProgress,
  saveSettings,
  setLabel,
  solvedOnReplay,
  startAttempt,
  stats,
} from "./storage";
import type { GameState, Letter, Mark, PlayedEntry, WordBank, WordId, WordsGameV1 } from "./types";
import { wordText } from "./types";

const MARK_TEXT: Record<Mark, string> = {
  correct: "correct position",
  present: "present elsewhere",
  absent: "absent",
};
const RANK: Record<Mark, number> = { absent: 0, present: 1, correct: 2 };
const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const BAD_ID = "Not a valid word ID.";

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

const now = (): string => new Date().toISOString();
const progressNow = () => progressOf(loadProgress());

/** "#1 Dad 4, #2 Cam X": labels are plain text; X marks a loss. */
function historyEl(entry: PlayedEntry | undefined): HTMLElement | null {
  if (!entry) return null;
  const p = h("p", { id: "history" });
  entry.attempts.forEach((a, i) => {
    if (i > 0) p.append(", ");
    p.append(`#${i + 1} ${a.label ? `${a.label} ` : ""}${a.guesses ?? "X"}`);
  });
  return p;
}

export function mount(root: HTMLElement, bank: WordBank): void {
  reconcile();
  const settingsLoaded = loadSettings();
  let settings = settingsLoaded.kind === "ok" ? settingsLoaded.value : DEFAULT_SETTINGS;
  const applySettings = (): void => {
    if (settings.colorblind) document.documentElement.dataset["colorblind"] = "";
    else delete document.documentElement.dataset["colorblind"];
  };
  applySettings();

  let current: WordId | null = null;
  let press: ((key: string) => boolean) | null = null;
  let saveCurrent: (() => void) | null = null;

  // Persistent shell: title, Play by ID, colorblind setting, live region, and the changing view.
  const title = h("h1");
  title.append(h("a", { href: "#/" }, "Words"));
  const input = h("input", {
    id: "pbi-input",
    type: "text",
    autocomplete: "off",
    autocapitalize: "characters",
    spellcheck: "false",
    placeholder: "W-0001",
  });
  const pbiError = h("span", { id: "pbi-error", role: "alert" });
  const form = h("form", { id: "pbi", novalidate: "" });
  form.append(h("label", { for: "pbi-input" }, "Play by ID"), input, h("button", { type: "submit" }, "Go"), pbiError);
  const cb = h("input", { type: "checkbox", id: "colorblind" });
  cb.checked = settings.colorblind;
  const opts = h("label", { id: "opts" });
  opts.append(cb, " Colorblind colors");
  const status = h("div", { id: "status", role: "status", "aria-live": "polite" });
  const view = h("main", { id: "view" });
  root.replaceChildren(title, form, opts, status, view);

  const say = (msg: string): void => {
    status.textContent = msg;
  };
  const go = (id: WordId): void => {
    const hash = `#/play/${id}`;
    if (location.hash === hash) route();
    else location.hash = hash;
  };
  const begin = (id: WordId): void => {
    startAttempt(id, now());
    go(id);
  };

  cb.addEventListener("change", () => {
    settings = { schemaVersion: 1, colorblind: cb.checked };
    saveSettings(settings);
    applySettings();
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const id = bank.parseWordId(input.value);
    if (id === null) {
      pbiError.textContent = BAD_ID;
      return;
    }
    pbiError.textContent = "";
    input.value = "";
    input.blur(); // so physical keys play the board, not the input
    begin(id);
  });

  document.addEventListener("keydown", (e) => {
    if (!press || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    const typing = t instanceof HTMLInputElement ? t.type !== "checkbox" : /^(TEXTAREA|SELECT)$/.test(t?.tagName ?? "");
    if (typing || t?.isContentEditable) return;
    if ((e.key === "Enter" || e.key === "Backspace" || /^[a-zA-Z]$/.test(e.key)) && press(e.key)) e.preventDefault();
  });
  window.addEventListener("games:before-update", () => saveCurrent?.());
  window.addEventListener("hashchange", route);

  function route(): void {
    press = null;
    saveCurrent = null;
    say("");
    const m = /^#\/play\/(.*)$/.exec(location.hash);
    if (!m) return renderHome();
    let id: WordId | null = null;
    try {
      id = bank.parseWordId(decodeURIComponent(m[1]!));
    } catch {
      /* invalid escape: treated as an invalid id */
    }
    if (id === null) {
      const back = h("a", { href: "#/" }, "Words home");
      view.replaceChildren(h("p", { id: "route-error", role: "alert" }, BAD_ID), back);
      return;
    }
    current = id;
    const saved = loadGame(id);
    // A finished word with no attempt in progress shows its result; only Play again starts a replay.
    if (saved.kind !== "ok" && progressNow().played[id]) return renderResult(id, null, null);
    renderBoard(id, startAttempt(id, now()));
  }

  function renderHome(): void {
    const s = stats(progressNow());
    const play = h("button", { id: "play", type: "button" }, "Play");
    play.addEventListener("click", () => begin(nextWord(bank, progressNow(), current)));
    const dist = h("ul", { class: "dist" });
    s.distribution.forEach((n, i) => dist.append(h("li", {}, `${i + 1}: ${n}`)));
    const list = h("ul", { id: "stats", class: "dist" });
    for (const [k, v] of [
      ["Played", s.played],
      ["Win %", Math.round(s.winRate * 100)],
      ["Current streak", s.currentStreak],
      ["Max streak", s.maxStreak],
    ] as const) {
      list.append(h("li", {}, `${k}: ${v}`));
    }
    const count = h("p", { id: "played-count" }, `${Object.keys(progressNow().played).length} played`);
    view.replaceChildren(count, play, h("h2", {}, "Statistics"), list, h("h2", {}, "Guess distribution"), dist);
  }

  function renderResult(id: WordId, state: GameState | null, grid: HTMLElement | null): void {
    const progress = progressNow();
    const entry = progress.played[id];
    const last = entry?.attempts[entry.attempts.length - 1];
    const won = state ? state.status === "won" : last?.result === "won";
    const n = state ? state.guesses.length : last?.guesses;
    const box = h("section", { id: "result" });
    box.append(
      h("h2", { id: "result-title" }, won ? `Solved in ${n}` : "Out of guesses"),
      h("p", { id: "answer" }, `${id}: the word was ${wordText(answerOf(bank, id)).toUpperCase()}`),
    );
    if (entry && solvedOnReplay(entry)) box.append(h("p", { class: "badge" }, "Solved on replay"));
    let hist = historyEl(entry);
    if (hist) box.append(hist);
    entry?.attempts.forEach((a, i) => {
      const field = h("input", { type: "text", autocomplete: "off" });
      field.value = a.label ?? "";
      const label = h("label", {}, `Who played? #${i + 1} `);
      label.append(field);
      const save = h("button", { type: "button" }, "Save");
      save.addEventListener("click", () => {
        const next = setLabel(progressNow(), id, i, field.value);
        if (saveProgress(next) !== "saved") return say("Could not save the label.");
        field.value = next.played[id]!.attempts[i]!.label ?? "";
        const fresh = historyEl(next.played[id]);
        if (hist && fresh) hist.replaceWith(fresh);
        hist = fresh;
        say("Saved.");
      });
      const row = h("div", { class: "who" });
      row.append(label, save);
      box.append(row);
    });
    const next = h("button", { id: "next", type: "button" }, "Next word");
    next.addEventListener("click", () => begin(nextWord(bank, progressNow(), id)));
    const again = h("button", { id: "again", type: "button" }, "Play again");
    again.addEventListener("click", () => begin(id));
    const actions = h("div", { class: "actions" });
    actions.append(next, again);
    box.append(actions);
    view.replaceChildren(h("p", { id: "word-id", class: "id" }, id), ...(grid ? [grid] : []), box);
  }

  function renderBoard(id: WordId, game: WordsGameV1): void {
    const answer = answerOf(bank, id);
    let state: GameState = newGame();
    for (const g of game.guesses) {
      const r = submit(state, g, answer, bank.guesses);
      if (r.ok) state = r.state;
    }
    let cur = "";
    const grid = h("div", { class: "grid", id: "grid" });
    const marksOf = (i: number) => score(state.guesses[i]!, answer);

    const draw = (revealRow = -1, shakeRow = -1): void => {
      grid.replaceChildren();
      for (let r = 0; r < MAX_GUESSES; r++) {
        const row = h("div", { class: shakeRow === r ? "row shake" : "row" });
        for (let c = 0; c < 5; c++) {
          const submitted = r < state.guesses.length;
          const letter = submitted ? state.guesses[r]![c]! : r === state.guesses.length ? (cur[c] ?? "") : "";
          const t = h("div", { class: revealRow === r ? "tile reveal" : "tile" }, letter.toUpperCase());
          if (submitted) {
            const mark = marksOf(r)[c]!;
            t.dataset["mark"] = mark;
            t.setAttribute("role", "img");
            t.setAttribute("aria-label", `${letter.toUpperCase()}, ${MARK_TEXT[mark]}`);
            if (mark !== "absent") t.append(h("span", { class: "sym", "aria-hidden": "true" }, mark === "correct" ? "✓" : "•"));
          }
          row.append(t);
        }
        grid.append(row);
      }
    };

    const keys = new Map<string, HTMLButtonElement>();
    const kb = h("div", { class: "kb", id: "keyboard" });
    const finished = (): boolean => state.status !== "playing";
    ROWS.forEach((letters, ri) => {
      const row = h("div", { class: "krow" });
      if (ri === 2) row.append(keyButton("Enter", "Enter", "Enter", true));
      for (const l of letters) {
        const b = keyButton(l, l.toUpperCase(), undefined, false);
        keys.set(l, b);
        row.append(b);
      }
      if (ri === 2) row.append(keyButton("Backspace", "⌫", "Backspace", true));
      kb.append(row);
    });
    function keyButton(k: string, text: string, label: string | undefined, wide: boolean): HTMLButtonElement {
      const b = h("button", { type: "button", class: wide ? "key wide" : "key", "data-key": k }, text);
      if (label) b.setAttribute("aria-label", label);
      b.addEventListener("click", () => handle(k));
      return b;
    }
    const drawKeys = (): void => {
      const best = new Map<Letter, Mark>();
      state.guesses.forEach((g, i) => {
        marksOf(i).forEach((m, c) => {
          const l = g[c]!;
          if (RANK[m] > (best.has(l) ? RANK[best.get(l)!] : -1)) best.set(l, m);
        });
      });
      for (const [l, b] of keys) {
        const m = best.get(l as Letter);
        if (m) {
          b.dataset["mark"] = m;
          b.setAttribute("aria-label", `${l.toUpperCase()}, ${MARK_TEXT[m]}`);
        }
      }
    };

    const save = (): void => {
      if (!finished()) saveGame(id, game);
    };
    saveCurrent = save;

    function finish(): void {
      press = null;
      saveCurrent = null;
      const r = finishAttempt(id, game, state.status as "won" | "lost", now());
      renderResult(id, state, grid);
      kb.hidden = true;
      if (r.saved !== "saved") say("Could not save this result.");
      else say(state.status === "won" ? "You won." : `Out of guesses. The word was ${wordText(answer).toUpperCase()}.`);
    }

    function handle(key: string): boolean {
      if (finished()) return false;
      if (key === "Backspace") cur = cur.slice(0, -1);
      else if (key === "Enter") {
        const r = submit(state, cur, answer, bank.guesses);
        if (!r.ok) {
          say(r.reason === "too-short" ? "Enter five letters." : "Not in word list.");
          draw(-1, state.guesses.length);
          return true;
        }
        state = r.state;
        cur = "";
        game = { ...game, guesses: state.guesses.map(wordText) };
        saveGame(id, game);
        say("");
        draw(state.guesses.length - 1);
        drawKeys();
        if (finished()) finish();
        return true;
      } else if (cur.length < 5) cur += key.toLowerCase();
      say("");
      draw();
      return true;
    }

    const idEl = h("p", { id: "word-id", class: "id" }, id);
    const hist = historyEl(progressNow().played[id]);
    view.replaceChildren(idEl, ...(hist ? [hist] : []), grid, kb);
    draw();
    drawKeys();
    press = handle;
    if (finished()) finish(); // an earlier completion could not be saved: retry it
  }

  route();
}
