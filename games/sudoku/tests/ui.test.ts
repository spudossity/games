// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BANK } from "../src/bank";
import { solve } from "../src/search";
import { gridFromGivens } from "../src/types";
import { mount, PAGE_SIZE } from "../src/ui";

const flush = () => new Promise((r) => setTimeout(r, 0));
const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const key = (k: string, init: KeyboardEventInit = {}) =>
  document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));

async function go(hash: string) {
  location.hash = hash;
  await flush();
}

// mount() registers document/window listeners; remove them between tests so mounts don't overlap.
type Registered = [EventTarget, string, EventListenerOrEventListenerObject];
let registered: Registered[] = [];
function trackListeners() {
  for (const target of [document, window] as EventTarget[]) {
    const add = target.addEventListener.bind(target);
    target.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, opts?: unknown) => {
      registered.push([target, type, fn]);
      add(type, fn, opts as AddEventListenerOptions);
    }) as typeof target.addEventListener;
  }
}
trackListeners();

afterEach(() => {
  for (const [t, type, fn] of registered) t.removeEventListener(type, fn);
  registered = [];
});

beforeEach(async () => {
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
  location.hash = "";
  await flush();
  mount($("#app"));
  await flush();
});

describe("sudoku UI (jsdom)", () => {
  it("lists a page of buttons from the loaded bank with level counts", () => {
    expect(document.querySelectorAll(".pick")).toHaveLength(PAGE_SIZE);
    expect($('.level[data-level="beginner"] .level-count').textContent).toBe("0 / 1000");
  });

  it("Play by ID accepts any case and shows an inline error for bad ids without crashing", async () => {
    const input = $("#play-id") as HTMLInputElement;
    input.value = "m-0421";
    $(".byid").dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await flush();
    expect($("#game-id").textContent).toBe("Game M-0421");

    await go("#/");
    ($("#play-id") as HTMLInputElement).value = "Q-1";
    $(".byid").dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    expect($("#id-error").textContent).toContain("Unknown puzzle ID");

    await go("#/play/M-9999");
    expect($("#id-error").textContent).toContain("Unknown puzzle ID");
  });

  it("keyboard: digits, arrows, backspace, N notes, undo/redo; givens stay fixed", async () => {
    await go("#/play/B-0001");
    const p = BANK.find((x) => x.id === "B-0001")!;
    const a = [...p.givens].findIndex((c) => c === "0");
    const cell = (i: number) => $(`.cell[data-i="${i}"]`);
    cell(a).click();
    key("5");
    expect(cell(a).querySelector(".val")!.textContent).toBe("5");
    key("Backspace");
    expect(cell(a).querySelector(".val")!.textContent).toBe("");
    key("ArrowRight");
    expect($(".cell.selected").dataset["i"]).toBe(String(a + 1));
    key("ArrowLeft");
    key("n");
    expect($("#notes").getAttribute("aria-pressed")).toBe("true");
    key("7");
    expect(cell(a).querySelectorAll(".notes i")[6]!.textContent).toBe("7");
    key("z", { ctrlKey: true });
    expect(cell(a).querySelectorAll(".notes i")).toHaveLength(0);
    key("z", { ctrlKey: true, shiftKey: true });
    expect(cell(a).querySelectorAll(".notes i")[6]!.textContent).toBe("7");
    key("z", { metaKey: true });
    key("n");

    const g = [...p.givens].findIndex((c) => c !== "0");
    cell(g).click();
    const before = cell(g).querySelector(".val")!.textContent;
    key(before === "9" ? "1" : "9");
    expect(cell(g).querySelector(".val")!.textContent).toBe(before);
  });

  it("ignores game shortcuts while an input has focus", async () => {
    await go("#/play/B-0001");
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    $(".cell:not(.given)").click();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "5", bubbles: true }));
    expect($(".cell:not(.given) .val").textContent).toBe("");
  });

  it("a full solve records progress; replay increments the count and restart leaves it alone", async () => {
    const id = "B-0001";
    const p = BANK.find((x) => x.id === id)!;
    const solution = solve(gridFromGivens(p.givens))!;
    const fill = () => {
      [...p.givens].forEach((c, i) => {
        if (c !== "0") return;
        $(`.cell[data-i="${i}"]`).click();
        key(String(solution[i]));
      });
    };
    await go(`#/play/${id}`);
    fill();
    expect($(".sheet").textContent).toContain(`Solved ${id}!`);
    let progress = JSON.parse(localStorage.getItem("sudoku:progress")!);
    expect(progress.solved[id].solveCount).toBe(1);

    await go("#/");
    expect($(`.pick[data-id="${id}"] .check`).textContent).toBe("✓");
    expect($('.level[data-level="beginner"] .level-count').textContent).toBe("1 / 1000");

    await go(`#/play/${id}`); // replay: a fresh board
    expect(document.querySelectorAll(".cell:not(.given) .val:not(:empty)")).toHaveLength(0);
    $(".cell:not(.given)").click();
    key("1");
    $("#restart").click();
    progress = JSON.parse(localStorage.getItem("sudoku:progress")!);
    expect(progress.solved[id].solveCount).toBe(1);
    fill();
    progress = JSON.parse(localStorage.getItem("sudoku:progress")!);
    expect(progress.solved[id].solveCount).toBe(2);
    expect(progress.solved[id].firstSolvedAt).toBeTruthy();
  });

  it("a corrupt progress record does not crash and is not wiped", async () => {
    localStorage.setItem("sudoku:progress", "{oops");
    document.body.innerHTML = '<div id="app"></div>';
    mount($("#app"));
    await flush();
    expect(document.querySelectorAll(".pick")).toHaveLength(PAGE_SIZE);
    expect(localStorage.getItem("sudoku:progress")).toBe("{oops");
  });

  it("hint opens an overlay, apply is undoable", async () => {
    await go("#/play/B-0003");
    key("h");
    expect($(".sheet").textContent).toContain("Hint:");
    $("#apply-hint").click();
    expect(($("#undo") as HTMLButtonElement).disabled).toBe(false);
    $("#undo").click();
    expect(($("#undo") as HTMLButtonElement).disabled).toBe(true);
  });
});
