// The loading screen. index.html paints READY (lit) and SET. (an outline) before any script runs. This module counts
// the pieces the film needs as they arrive, fills the bar with them, then hands over to the film, which lights SET.
// Nothing here waits forever: a face or a picture that fails is skipped, and if the film itself cannot start the
// visitor gets the plain first page that sits under the loading screen (#about-text in index.html).
import { CONTENT as C } from "./content.js";
import { isPlainKey } from "./keys.js";

const STALL_MS = 8000;         // nothing new arrived for this long: go on without the film
const EXTRA_MS = 2500;         // once the film is in, fonts and first-page pictures may hold it this much longer
const BAR_MS = 120;            // the bar's own travel time (css/style.css .bt-bar)
const RECENT_MS = 24 * 60 * 60 * 1000; // whoever saw the opening this recently goes straight in
const SEEN_KEY = "techrun-opening";

const LIBS = [["gsap", "/gsap@"], ["Lenis", "/lenis@"]];
const FACES = ['900 100px "Tektur"', '400 100px "Tiny5"'];
const A = C.assets;
const FIRST_PAGE = [A.logo.black, A.runnerStatic.cyber, A.irunph, A.bg.bliss];

const page = document.documentElement, boot = document.getElementById("boot");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const soft = (promise, what) => promise.catch((e) => console.error(what, e)); // a missing extra is logged, not fatal

// ---------- progress ----------
let total = 1, here = 1, lastNews = performance.now(); // the page itself is the first piece
const drawBar = (p) => boot.style.setProperty("--p", p.toFixed(3));
function piece(promise) {
  total++;
  return promise.then((value) => {
    here++; lastNews = performance.now();
    drawBar(here / total);
    return value;
  });
}
let watch = 0;
const stalled = new Promise((_, fail) => {
  watch = setInterval(() => { if (performance.now() - lastNews > STALL_MS) fail(new Error("loading stalled")); }, 500);
});

// ---------- pieces ----------
const library = ([name, path]) => new Promise((done, fail) => {
  if (globalThis[name]) return done();
  const tag = document.querySelector(`script[src*="${path}"]`);
  tag.addEventListener("load", done, { once: true });
  tag.addEventListener("error", () => fail(new Error(`${name} did not load`)), { once: true });
});
const modulefile = (link) => new Promise((done) => {
  if (performance.getEntriesByName(link.href).length) return done();
  for (const type of ["load", "error"]) link.addEventListener(type, done, { once: true });
});
const picture = (src) => { const img = new Image(); img.src = src; return img.decode(); };

// ---------- who goes straight in ----------
let eager = calm;
function seenRecently() {
  try { return Date.now() - Number(localStorage.getItem(SEEN_KEY)) < RECENT_MS; } catch { return false; } // storage can be blocked
}
function remember() {
  try { localStorage.setItem(SEEN_KEY, String(Date.now())); } catch { /* private mode: the full opening plays again */ }
}
// a key, a tap or a scroll while loading is remembered and used as soon as there is something to show
const early = new AbortController();
for (const type of ["pointerdown", "wheel", "touchmove", "keydown"]) {
  addEventListener(type, (e) => { if (type !== "keydown" || isPlainKey(e)) eager = true; }, { passive: true, signal: early.signal });
}

// ---------- go ----------
async function openFilm() {
  const faces = Promise.all(FACES.map((face) => piece(soft(document.fonts.load(face), "font"))));
  for (const link of document.querySelectorAll('link[rel="modulepreload"]')) piece(modulefile(link));
  const pictures = Promise.all(FIRST_PAGE.map((src) => soft(picture(src), src)));
  await Promise.race([Promise.all(LIBS.map((lib) => piece(library(lib)))), stalled]);
  const film = await Promise.race([piece(import("./main.js")), stalled]);

  const extra = wait(EXTRA_MS);
  await Promise.race([calm ? Promise.all([faces, pictures]) : faces, extra]);
  drawBar(1);
  if (!calm) await wait(BAR_MS);
  early.abort();
  film.start({ straightIn: eager || seenRecently(), pictures: Promise.race([pictures, extra]), opened: remember });
}

page.classList.add("loading"); // the script is alive: switches off the CSS fail-safe that would drop the screen
openFilm().catch((e) => {
  console.error("film", e);
  page.classList.remove("film");
  page.classList.add("static");
}).finally(() => clearInterval(watch));
