import "./words.css";
import answersUrl from "./answers.json?url";
import guessesUrl from "./guesses.json?url";
import { loadBank } from "./bank";
import { mount } from "./ui";

async function boot(): Promise<void> {
  const root = document.getElementById("app");
  if (!root) return;
  try {
    const [a, g] = await Promise.all([fetch(answersUrl), fetch(guessesUrl)]);
    if (!a.ok || !g.ok) throw new Error("word lists unavailable");
    mount(root, loadBank(await a.json(), await g.json()));
  } catch (err) {
    root.textContent = "Could not load the word lists.";
    console.error(err);
  }
}

void boot();
