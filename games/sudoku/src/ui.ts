// DOM UI: puzzle picker, Play by ID, the board, toolbar, pad and overlays. No inline styles or handlers (CSP).
import { ALL_LEVELS, BY_LEVEL, LEVEL_LABEL, getPuzzle, parsePuzzleId } from "./bank";
import {
  boardGrid,
  computeHint,
  conflictCells,
  isSolved,
  newGame,
  noteBit,
  openPuzzle,
  peersFor,
  reduce,
  type Action,
  type Session,
} from "./game";
import {
  loadProgress,
  loadSettings,
  loadSudokuPuzzle,
  recordSolve,
  resetProgress,
  resetSudokuPuzzle,
  saveProgress,
  saveSettings,
  saveSudokuPuzzle,
  type Loaded,
  type SudokuProgressV1,
  type SudokuSettingsV1,
} from "./storage";
import type { Hint } from "./logic";
import { SHAPES, type CellIndex, type Digit, type GameState, type Level, type PuzzleId } from "./types";

export const PAGE_SIZE = 100;
const digitsFor = (size: number): readonly Digit[] => ([1, 2, 3, 4, 5, 6, 7, 8, 9] as const).slice(0, size);

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  text = "",
  attrs: Record<string, string> = {},
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function button(cls: string, text: string, label?: string): HTMLButtonElement {
  const b = el("button", cls, text, { type: "button" });
  if (label) b.setAttribute("aria-label", label);
  return b;
}

export function formatTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const DEFAULT_SETTINGS: SudokuSettingsV1 = { schemaVersion: 1, highlightConflicts: true, lastPuzzleId: null };
const EMPTY_PROGRESS: SudokuProgressV1 = { schemaVersion: 1, solved: {} };

export function mount(root: HTMLElement): void {
  let settings: SudokuSettingsV1 = DEFAULT_SETTINGS;
  const loadedSettings = loadSettings();
  if (loadedSettings.kind === "ok") settings = loadedSettings.value;

  let progressLoad: Loaded<SudokuProgressV1> = loadProgress();
  let progress: SudokuProgressV1 = progressLoad.kind === "ok" ? progressLoad.value : EMPTY_PROGRESS;

  let pickerLevel: Level = "beginner";
  let pickerPage = 0;
  let idError = "";

  /** Tears down the current view's global listeners when the route changes. */
  let cleanup: (() => void) | null = null;

  function route(): void {
    cleanup?.();
    cleanup = null;
    root.replaceChildren();
    const m = /^#\/play\/(.*)$/.exec(location.hash);
    if (m) {
      let raw = m[1]!;
      try {
        raw = decodeURIComponent(raw);
      } catch {
        /* keep raw; parsePuzzleId rejects it */
      }
      const id = parsePuzzleId(raw);
      if (id !== null) return void (cleanup = renderPlay(id));
      idError = `Unknown puzzle ID "${raw.slice(0, 20)}".`;
    }
    renderHome();
    if (m) history.replaceState(null, "", `${location.pathname}${location.search}#/`);
  }

  // ------------------------------------------------------------------ home

  const solvedCount = (level: Level) => BY_LEVEL[level].filter((p) => progress.solved[p.id] !== undefined).length;

  function randomUnsolved(level: Level): PuzzleId {
    const all = BY_LEVEL[level];
    const open = all.filter((p) => progress.solved[p.id] === undefined);
    const pool = open.length > 0 ? open : all;
    return pool[Math.floor(Math.random() * pool.length)]!.id;
  }

  function renderHome(): void {
    const wrap = el("div", "home");
    const head = el("header", "bar");
    const back = el("a", "btn back", "‹", { href: "/games/", "aria-label": "Back to all games" });
    head.append(back, el("h1", "title", "Sudoku"));
    wrap.append(head);

    const body = el("main", "home-body");

    const last = settings.lastPuzzleId;
    if (last !== null) {
      body.append(el("a", "btn wide", `Continue ${last}`, { href: `#/play/${last}`, id: "continue" }));
    }

    const form = el("form", "byid");
    const label = el("label", "", "Play by ID", { for: "play-id" });
    const input = el("input", "", "", {
      id: "play-id",
      type: "text",
      autocomplete: "off",
      autocapitalize: "characters",
      spellcheck: "false",
      placeholder: "M-0421",
      maxlength: "12",
    });
    const go = button("btn", "Go");
    go.type = "submit";
    const err = el("p", "error", idError, { id: "id-error", role: "alert" });
    idError = "";
    form.append(label, input, go, err);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const id = parsePuzzleId(input.value);
      if (id === null) {
        err.textContent = "Unknown puzzle ID. Use a level letter (T, S, B, E, M, H or X), a hyphen and four digits, like M-0421.";
        return;
      }
      location.hash = `#/play/${id}`;
    });
    body.append(form);

    if (progressLoad.kind === "read-only") {
      const note = el("p", "notice", "Solved-puzzle progress can't be read, so it won't be saved. ");
      const reset = button("btn small", "Reset progress");
      reset.addEventListener("click", () => {
        resetProgress();
        progressLoad = loadProgress();
        progress = EMPTY_PROGRESS;
        route();
      });
      note.append(reset);
      body.append(note);
    }

    const tabs = el("div", "levels", "", { role: "group", "aria-label": "Level" });
    for (const level of ALL_LEVELS) {
      const b = button("btn level", "", undefined);
      b.dataset["level"] = level;
      b.append(
        el("span", "level-name", LEVEL_LABEL[level]),
        el("span", "level-count", `${solvedCount(level)} / ${BY_LEVEL[level].length}`),
      );
      b.setAttribute("aria-pressed", String(level === pickerLevel));
      b.addEventListener("click", () => {
        pickerLevel = level;
        pickerPage = 0;
        route();
      });
      tabs.append(b);
    }
    body.append(tabs);

    const puzzles = BY_LEVEL[pickerLevel];
    const pages = Math.max(1, Math.ceil(puzzles.length / PAGE_SIZE));
    const random = button("btn wide", `New ${LEVEL_LABEL[pickerLevel]} game (random unsolved)`);
    random.id = "new-game";
    random.addEventListener("click", () => {
      location.hash = `#/play/${randomUnsolved(pickerLevel)}`;
    });
    body.append(random);

    const grid = el("div", "picker", "", { id: "picker" });
    for (const p of puzzles.slice(pickerPage * PAGE_SIZE, (pickerPage + 1) * PAGE_SIZE)) {
      const solved = progress.solved[p.id] !== undefined;
      const a = el("a", solved ? "pick solved" : "pick", "", { href: `#/play/${p.id}` });
      a.dataset["id"] = p.id;
      a.append(el("span", "pick-id", p.id));
      if (solved) {
        a.append(el("span", "check", "✓", { "aria-hidden": "true" }));
        a.setAttribute("aria-label", `${p.id}, solved`);
      }
      grid.append(a);
    }
    body.append(grid);

    const pager = el("div", "pager");
    const prev = button("btn", "‹ Prev");
    const next = button("btn", "Next ›");
    prev.disabled = pickerPage === 0;
    next.disabled = pickerPage >= pages - 1;
    prev.addEventListener("click", () => {
      pickerPage--;
      route();
    });
    next.addEventListener("click", () => {
      pickerPage++;
      route();
    });
    pager.append(prev, el("span", "", `Page ${pickerPage + 1} / ${pages}`, { id: "page-label" }), next);
    body.append(pager);

    wrap.append(body);
    root.append(wrap);
  }

  // ------------------------------------------------------------------ play

  function renderPlay(id: PuzzleId): () => void {
    const puzzle = getPuzzle(id);
    const session: Session = openPuzzle(puzzle); // the solution is computed once, here

    let state: GameState = newGame(id, SHAPES[puzzle.level]);
    let elapsedBase = 0;
    let done = false;
    let notice = "";
    let noticeReset = false;
    let selected: CellIndex | null = null;
    let notesMode = false;
    let hint: Hint | null = null;

    // Resume an in-progress game. A completed record means replay: start a fresh board.
    const saved = loadSudokuPuzzle(id);
    if (saved.kind === "ok") {
      const fits = saved.value.state.puzzleId === id && saved.value.state.cells.every((c, i) => session.givens[i] === null || (c.value === null && c.notes === 0));
      if (!saved.value.completed && fits) {
        state = saved.value.state;
        elapsedBase = saved.value.elapsedMs ?? 0;
      } else if (!fits) {
        notice = "Saved progress for this puzzle doesn't match it. Starting fresh.";
      }
    } else if (saved.kind === "read-only") {
      notice = "Progress for this puzzle can't be saved.";
      noticeReset = true;
    }
    if (settings.lastPuzzleId !== id) {
      settings = { ...settings, lastPuzzleId: id };
      saveSettings(settings);
    }

    let lastTick = Date.now();
    let running = !done && document.visibilityState !== "hidden";
    const elapsed = () => elapsedBase + (running ? Date.now() - lastTick : 0);

    // ---- DOM
    const app = el("div", "app");
    const header = el("header", "bar");
    const back = el("a", "btn back", "‹", { href: "#/", "aria-label": "Puzzle list" });
    const title = el("span", "title", `Game ${id}`, { id: "game-id" });
    const timer = el("span", "timer", "0:00", { id: "timer" });
    const conflictsBtn = button("btn", "Conflicts", "Highlight conflicts");
    conflictsBtn.id = "conflicts";
    const restartBtn = button("btn", "↺", "Restart puzzle");
    restartBtn.id = "restart";
    header.append(back, title, timer, conflictsBtn, restartBtn);

    const shape = SHAPES[puzzle.level];
    const { size } = shape;
    const cells = size * size;
    const DIGITS = digitsFor(size);
    const peerTable = peersFor(shape);
    const board = el("div", "board", "", { id: "board", role: "grid", "aria-label": "Sudoku board" });
    board.dataset["size"] = String(size);
    const cellEls: HTMLButtonElement[] = [];
    for (let i = 0; i < cells; i++) {
      const c = el("button", "cell", "", { type: "button", role: "gridcell" });
      c.dataset["i"] = String(i);
      const row = Math.floor(i / size);
      const col = i % size;
      // Box borders come from Shape, never on the board's outer edges.
      if ((col + 1) % shape.boxCols === 0 && col !== size - 1) c.classList.add("br");
      if ((row + 1) % shape.boxRows === 0 && row !== size - 1) c.classList.add("bb");
      c.append(el("span", "val"), el("span", "notes"));
      cellEls.push(c);
      board.append(c);
    }

    const panel = el("div", "panel");
    const toolbar = el("div", "toolbar", "", { role: "toolbar" });
    const notesBtn = button("btn tool", "Notes", "Pencil notes");
    notesBtn.id = "notes";
    const undoBtn = button("btn tool", "Undo");
    undoBtn.id = "undo";
    const redoBtn = button("btn tool", "Redo");
    redoBtn.id = "redo";
    const hintBtn = button("btn tool", "Hint");
    hintBtn.id = "hint";
    const eraseBtn = button("btn tool", "Erase");
    eraseBtn.id = "erase";
    toolbar.append(notesBtn, undoBtn, redoBtn, hintBtn, eraseBtn);

    const hintLine = el("div", "hintline", "", { id: "hintline", "aria-live": "polite" });
    const pad = el("div", "pad");
    pad.dataset["size"] = String(size);
    const padBtns = DIGITS.map((d) => {
      const b = button("btn digit", String(d));
      b.dataset["digit"] = String(d);
      pad.append(b);
      return b;
    });
    panel.append(toolbar, hintLine, pad);
    app.append(header, board, panel);
    root.append(app);

    // ---- rendering
    function hintCells(): ReadonlySet<number> {
      if (hint === null) return new Set();
      if (hint.kind === "wrong-entry") return new Set(hint.cells);
      if (hint.kind === "step") {
        const s = new Set<number>(hint.step.cells);
        if (hint.step.kind === "place") s.add(hint.step.placements[0].cell);
        else for (const e of hint.step.eliminations) s.add(e.cell);
        return s;
      }
      return new Set();
    }

    function updateBoard(): void {
      const grid = boardGrid(session.givens, state);
      const conflicts = settings.highlightConflicts ? conflictCells(grid, shape) : new Set<number>();
      const sel = selected;
      const peers = sel === null ? new Set<number>() : new Set(peerTable[sel]);
      const selVal = sel === null ? null : grid[sel];
      const hl = hintCells();
      for (let i = 0; i < cells; i++) {
        const c = cellEls[i]!;
        const given = session.givens[i] !== null;
        const pc = state.cells[i]!;
        const v = grid[i] ?? null;
        const valEl = c.firstElementChild as HTMLElement;
        const notesEl = c.lastElementChild as HTMLElement;
        valEl.textContent = v === null ? "" : String(v);
        if (v === null && pc.notes !== 0) {
          if (notesEl.childElementCount === 0) for (const d of DIGITS) notesEl.append(el("i"));
          DIGITS.forEach((d, k) => {
            (notesEl.children[k] as HTMLElement).textContent = (pc.notes & noteBit(d)) !== 0 ? String(d) : "";
          });
        } else if (notesEl.childElementCount > 0) {
          notesEl.replaceChildren();
        }
        c.classList.toggle("given", given);
        c.classList.toggle("selected", i === sel);
        c.classList.toggle("peer", peers.has(i));
        c.classList.toggle("same", v !== null && v === selVal && i !== sel);
        c.classList.toggle("conflict", conflicts.has(i));
        c.classList.toggle("hinted", hl.has(i));
        const r = Math.floor(i / size) + 1;
        const k = (i % size) + 1;
        c.setAttribute(
          "aria-label",
          `Row ${r}, column ${k}, ${v === null ? (pc.notes !== 0 ? "notes" : "empty") : `${v}${given ? ", given" : ""}`}`,
        );
        c.setAttribute("aria-selected", String(i === sel));
      }
      notesBtn.setAttribute("aria-pressed", String(notesMode));
      conflictsBtn.setAttribute("aria-pressed", String(settings.highlightConflicts));
      undoBtn.disabled = state.past.length === 0;
      redoBtn.disabled = state.future.length === 0;
      updateHintLine();
    }

    function updateHintLine(): void {
      hintLine.replaceChildren();
      hintLine.classList.toggle("is-notice", notice !== "");
      if (notice !== "") {
        hintLine.append(el("span", "msg", notice));
        if (noticeReset) {
          const r = button("btn small", "Reset");
          r.id = "reset-puzzle";
          r.addEventListener("click", () => {
            resetSudokuPuzzle(id);
            notice = "";
            noticeReset = false;
            persist();
            updateHintLine();
          });
          hintLine.append(r);
        }
        return;
      }
      let text = notesMode ? "Notes mode: digits toggle pencil marks." : "";
      if (hint?.kind === "step") text = `Hint: ${hint.step.technique.replace("-", " ")}`;
      else if (hint?.kind === "wrong-entry") text = "Check the highlighted entry.";
      else if (hint?.kind === "solved") text = "Already solved.";
      else if (hint?.kind === "stuck") text = "No logical step found.";
      hintLine.append(el("span", "msg", text));
    }

    function tickTimer(): void {
      timer.textContent = formatTime(elapsed());
    }

    // ---- overlays
    let overlay: HTMLElement | null = null;
    function closeOverlay(): void {
      overlay?.remove();
      overlay = null;
    }
    function openOverlay(heading: string, lines: string[], buttons: HTMLButtonElement[]): void {
      closeOverlay();
      const o = el("div", "overlay");
      const sheet = el("div", "sheet", "", { role: "dialog", "aria-modal": "true", "aria-label": heading });
      sheet.append(el("h2", "", heading));
      for (const l of lines) sheet.append(el("p", "", l));
      const actions = el("div", "actions");
      actions.append(...buttons);
      sheet.append(actions);
      o.append(sheet);
      app.append(o);
      overlay = o;
      buttons[0]?.focus();
    }

    function showHintSheet(): void {
      if (hint?.kind !== "step") return;
      const apply = button("btn", "Apply hint");
      apply.id = "apply-hint";
      apply.addEventListener("click", () => {
        closeOverlay();
        dispatch({ type: "hint" });
      });
      const close = button("btn", "Close");
      close.id = "close-hint";
      close.addEventListener("click", closeOverlay);
      openOverlay(`Hint: ${hint.step.technique.replace("-", " ")}`, [hint.explanation], [apply, close]);
    }

    function showSolved(): void {
      const entry = progress.solved[id];
      const lines = [`Time ${formatTime(elapsed())}.`];
      if (entry) lines.push(`Best ${formatTime(entry.bestTimeMs)}. Solved ${entry.solveCount} time${entry.solveCount === 1 ? "" : "s"}.`);
      const next = button("btn", "Next puzzle");
      next.id = "next-puzzle";
      next.addEventListener("click", () => {
        closeOverlay();
        location.hash = `#/play/${randomUnsolved(puzzle.level)}`;
      });
      const list = button("btn", "Puzzle list");
      list.addEventListener("click", () => {
        pickerLevel = puzzle.level;
        pickerPage = Math.floor(BY_LEVEL[puzzle.level].findIndex((p) => p.id === id) / PAGE_SIZE);
        location.hash = "#/";
      });
      const close = button("btn", "Close");
      close.addEventListener("click", closeOverlay);
      openOverlay(`Solved ${id}!`, lines, [next, list, close]);
      overlay?.classList.add("solved-overlay");
    }

    // ---- persistence
    function persist(): void {
      if (state.past.length === 0 && state.future.length === 0 && !done) return; // save only started puzzles
      const res = saveSudokuPuzzle({
        schemaVersion: 1,
        state,
        completed: done,
        updatedAt: new Date().toISOString(),
        elapsedMs: Math.round(elapsed()),
      });
      if (res === "failed") {
        notice = "Can't save progress (storage full or unavailable). Keep playing; it stays in memory.";
        noticeReset = false;
      } else if (res === "blocked" && notice === "") {
        notice = "Progress for this puzzle can't be saved.";
        noticeReset = true;
      }
    }

    function pauseClock(): void {
      if (running) {
        elapsedBase += Date.now() - lastTick;
        running = false;
      }
    }
    function resumeClock(): void {
      if (!running && !done) {
        lastTick = Date.now();
        running = true;
      }
    }

    // ---- actions
    function dispatch(action: Action): void {
      if (done && action.type !== "restart") return;
      const next = reduce(session, state, action);
      if (next === state) return;
      state = next;
      hint = null;
      if (action.type === "restart") {
        elapsedBase = 0;
        lastTick = Date.now();
        done = false;
        resumeClock();
      }
      if (action.type !== "restart" && isSolved(session, state)) {
        done = true;
        const time = Math.round(elapsed());
        pauseClock();
        const res = saveProgressSafely(time);
        if (res) notice = res;
        persist();
        updateBoard();
        tickTimer();
        showSolved();
        return;
      }
      persist();
      updateBoard();
    }

    /** Records the solve; returns a notice if progress could not be saved. */
    function saveProgressSafely(timeMs: number): string {
      progress = recordSolve(progress, id, timeMs, new Date().toISOString());
      const r = saveProgress(progress);
      if (r === "blocked") return "Solved, but solved-puzzle progress can't be saved.";
      if (r === "failed") return "Solved, but progress couldn't be saved (storage full or unavailable).";
      return "";
    }

    function enter(d: Digit): void {
      if (selected === null || done) return;
      // Notes don't apply to a filled cell, so a digit there replaces the value even in Notes mode.
      const filled = state.cells[selected]!.value !== null;
      dispatch({ type: notesMode && !filled ? "note" : "digit", cell: selected, digit: d });
      updateBoard();
    }
    function erase(): void {
      if (selected !== null) dispatch({ type: "erase", cell: selected });
    }
    function toggleNotes(): void {
      notesMode = !notesMode;
      updateBoard();
    }
    function showHint(): void {
      if (done) return;
      if (hint?.kind === "step") return showHintSheet();
      hint = computeHint(session, state);
      updateBoard();
      if (hint.kind === "step") showHintSheet();
    }
    function select(i: number): void {
      selected = i as CellIndex;
      updateBoard();
    }
    function move(dr: number, dc: number): void {
      const cur = selected ?? Math.floor(size / 2) * size + Math.floor(size / 2); // centre cell (40 on 9×9)
      const r = Math.min(size - 1, Math.max(0, Math.floor(cur / size) + (selected === null ? 0 : dr)));
      const c = Math.min(size - 1, Math.max(0, (cur % size) + (selected === null ? 0 : dc)));
      select(r * size + c);
    }

    board.addEventListener("click", (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>(".cell");
      if (t) select(Number(t.dataset["i"]));
    });
    padBtns.forEach((b, k) => b.addEventListener("click", () => enter(DIGITS[k]!)));
    notesBtn.addEventListener("click", toggleNotes);
    undoBtn.addEventListener("click", () => dispatch({ type: "undo" }));
    redoBtn.addEventListener("click", () => dispatch({ type: "redo" }));
    hintBtn.addEventListener("click", showHint);
    eraseBtn.addEventListener("click", erase);
    restartBtn.addEventListener("click", () => dispatch({ type: "restart" }));
    conflictsBtn.addEventListener("click", () => {
      settings = { ...settings, highlightConflicts: !settings.highlightConflicts };
      saveSettings(settings);
      updateBoard();
    });
    // Pinch on the board must not zoom (Safari); the rest of the page keeps normal zoom.
    board.addEventListener("gesturestart", (e) => e.preventDefault());

    function onKey(e: KeyboardEvent): void {
      const t = e.target;
      if (t instanceof Element && t.closest("select, input, textarea, [role=dialog]")) {
        if (e.key === "Escape" && overlay && !overlay.classList.contains("solved-overlay")) closeOverlay();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && !e.altKey) {
        if (k === "z") {
          e.preventDefault();
          dispatch({ type: e.shiftKey ? "redo" : "undo" });
        } else if (k === "y" && e.ctrlKey) {
          e.preventDefault();
          dispatch({ type: "redo" });
        }
        return;
      }
      if (e.altKey) return;
      const numpad = /^Numpad([1-9])$/.exec(e.code);
      if (/^[1-9]$/.test(e.key) || numpad) {
        e.preventDefault();
        const d = Number(numpad ? numpad[1] : e.key);
        if (d <= size) enter(d as Digit);
        return;
      }
      switch (e.key) {
        case "ArrowUp": e.preventDefault(); return move(-1, 0);
        case "ArrowDown": e.preventDefault(); return move(1, 0);
        case "ArrowLeft": e.preventDefault(); return move(0, -1);
        case "ArrowRight": e.preventDefault(); return move(0, 1);
        case "Backspace":
        case "Delete": e.preventDefault(); return erase();
      }
      if (k === "n") toggleNotes();
      else if (k === "h") showHint();
    }
    document.addEventListener("keydown", onKey);

    function flush(): void {
      persist();
    }
    function onVisibility(): void {
      if (document.visibilityState === "hidden") {
        pauseClock();
        flush();
      } else resumeClock();
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    const interval = window.setInterval(tickTimer, 1000);

    tickTimer();
    updateBoard();

    return () => {
      flush();
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      window.clearInterval(interval);
    };
  }

  window.addEventListener("hashchange", route);
  route();
}
