// /games/pwa.js: the one shared client script. Registers the single service worker,
// checks for updates, shows the update prompt and the offline/version status.
// Built as a classic script (no module syntax) and loaded by every page.
declare const __GAMES_VERSION__: string;

const SW_URL = "/games/sw.js";
const SCOPE = "/games/";
const THROTTLE_MS = 3000;
const UPDATE_EVENT = "games:before-update";

let lastCheck = 0;
let accepted = false;
let reloading = false;

function setText(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function showPrompt(reg: ServiceWorkerRegistration): void {
  if (document.getElementById("update-prompt")) return;
  const btn = document.createElement("button");
  btn.id = "update-prompt";
  btn.type = "button";
  btn.textContent = "Update ready, tap to refresh";
  const css: Record<string, string> = {
    position: "fixed",
    left: "50%",
    top: "max(0.5rem, env(safe-area-inset-top))",
    transform: "translateX(-50%)",
    "min-height": "44px",
    padding: "0.75rem 1.25rem",
    border: "0",
    "border-radius": "999px",
    background: "#1f3a5f",
    color: "#fff",
    font: "600 1rem system-ui, sans-serif",
    "z-index": "2147483647",
    "touch-action": "manipulation",
  };
  for (const [k, v] of Object.entries(css)) btn.style.setProperty(k, v);
  btn.addEventListener("click", () => {
    // Let the running game save before the reload.
    window.dispatchEvent(new CustomEvent(UPDATE_EVENT));
    accepted = true;
    if (reg.waiting) reg.waiting.postMessage({ type: "SKIP_WAITING" });
    else reload(); // another window already activated the new worker
  });
  document.body.append(btn);
  // Reserve the banner's space so pages that lay out to the full viewport (the Sudoku game) shrink
  // below it instead of sitting under it. Pages that don't use the variable are unaffected.
  const reserve = `calc(max(0.5rem, env(safe-area-inset-top)) + ${btn.offsetHeight}px + 0.25rem)`;
  document.documentElement.style.setProperty("--update-banner-h", reserve);
}

function reload(): void {
  if (reloading) return;
  reloading = true;
  location.reload();
}

function watchInstalling(reg: ServiceWorkerRegistration, worker: ServiceWorker): void {
  worker.addEventListener("statechange", () => {
    if (worker.state === "installed" && navigator.serviceWorker.controller) showPrompt(reg);
    if (worker.state === "activated") setText("offline-status", "Ready for offline use");
    if (worker.state === "redundant" && !reg.active) {
      setText("offline-status", "Offline use is not ready. Reload while online to retry.");
    }
  });
}

async function start(): Promise<void> {
  setText("version", `Version ${__GAMES_VERSION__}`);
  if (!("serviceWorker" in navigator)) return;
  const sw = navigator.serviceWorker;
  const hadController = sw.controller !== null;
  const isHub = location.pathname === SCOPE;

  let claimPending = !hadController;
  sw.addEventListener("controllerchange", () => {
    if (claimPending) {
      claimPending = false; // the first install claimed this page; not an update
      return;
    }
    if (accepted) reload();
    else void sw.getRegistration(SCOPE).then((r) => r && showPrompt(r)); // never reload on our own
  });

  const reg = await sw.register(SW_URL, { scope: SCOPE, updateViaCache: "none" });

  if (reg.active?.state === "activated") setText("offline-status", "Ready for offline use");
  else setText("offline-status", "Preparing for offline use…");
  if (reg.installing) watchInstalling(reg, reg.installing);
  reg.addEventListener("updatefound", () => {
    if (reg.installing) watchInstalling(reg, reg.installing);
  });
  void sw.ready.then(() => {
    if (reg.active?.state === "activated" || reg.active) setText("offline-status", "Ready for offline use");
  });

  if (reg.waiting && hadController) {
    if (isHub) {
      // Cold launch of the hub: apply the waiting worker now, then reload once.
      accepted = true;
      reg.waiting.postMessage({ type: "SKIP_WAITING" });
    } else {
      showPrompt(reg);
    }
  }

  const check = (): void => {
    const now = Date.now();
    if (!navigator.onLine || now - lastCheck < THROTTLE_MS) return;
    lastCheck = now;
    reg.update().catch(() => {
      /* offline or failed: keep the current version */
    });
  };
  check();
  window.addEventListener("pageshow", check);
  window.addEventListener("online", check);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check();
  });

  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standalone) void navigator.storage?.persist?.().catch(() => undefined);
}

function boot(): void {
  start().catch((err: unknown) => {
    setText("offline-status", "Offline use is not ready. Reload while online to retry.");
    console.error(err);
  });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
