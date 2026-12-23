// Keyboard control of the film: the arrows, Page Up / Down, Space, Home and End move from resting frame to resting
// frame, and Tab walks through the links of every scene, not only those of the scene on screen.

const NAMED = /^(Enter|Escape|Tab|Arrow|Page|Home|End|Backspace)/;
/** A key that means something by itself: not a lone modifier, a function key or half of a browser shortcut. */
export const isPlainKey = (e) => !e.ctrlKey && !e.metaKey && !e.altKey && (e.key?.length === 1 || NAMED.test(e.key || ""));

const NEXT = new Set(["ArrowDown", "PageDown", " "]), PREV = new Set(["ArrowUp", "PageUp"]);
const TYPING = "input, textarea, select, [contenteditable]";
const NEAR_PX = 8;             // this close to a stop counts as being on it

/**
 * stops:  [{ y, scene }] in scroll order, one per resting frame
 * film:   { ready(), y(), scene(), move(y, quick, done) } from js/main.js
 */
export function initKeys({ stops, film }) {
  let going = null;            // stop a move is on its way to, so quick presses add up
  const go = (stop, quick, done) => {
    going = stop;
    film.move(stop.y, quick, () => { if (going === stop) going = null; done?.(); });
  };
  const step = (dir) => {
    if (going) return stops[stops.indexOf(going) + dir];
    const y = film.y();
    return dir > 0 ? stops.find((s) => s.y > y + NEAR_PX) : stops.findLast((s) => s.y < y - NEAR_PX);
  };
  const linksOf = (scene) => [...scene.root.querySelectorAll("a[href], button:not([disabled])")];

  // Tab leaves a scene by its last link (Shift+Tab by its first): bring the next scene with links, then focus there.
  // At either end of the film the browser takes over again, so focus is never trapped.
  function tab(e) {
    const dir = e.shiftKey ? -1 : 1, here = film.scene(), links = linksOf(here), at = links.indexOf(document.activeElement);
    if (at >= 0 && links[at + dir]) return;
    if (at < 0 && links.length && document.activeElement === document.body && !going) {
      e.preventDefault();
      links.at(dir > 0 ? 0 : -1).focus({ preventScroll: true });
      return;
    }
    const from = stops.findIndex((s) => s.scene === (going?.scene || here));
    let to = null;
    for (let i = from + dir; i >= 0 && i < stops.length && !to; i += dir) if (linksOf(stops[i].scene).length) to = stops[i];
    if (!to) return;
    e.preventDefault();
    go(to, true, () => linksOf(to.scene).at(dir > 0 ? 0 : -1).focus({ preventScroll: true }));
  }

  addEventListener("wheel", () => { going = null; }, { passive: true });
  addEventListener("touchstart", () => { going = null; }, { passive: true });
  addEventListener("keydown", (e) => {
    if (e.defaultPrevented || !film.ready() || !isPlainKey(e) || document.querySelector("dialog[open]")) return;
    if (e.key === "Tab") return tab(e);
    const on = e.target.closest?.(TYPING) || (e.key === " " && e.target.closest?.("button"));
    if (on) return;
    const back = PREV.has(e.key) || (e.key === " " && e.shiftKey);
    const to = e.key === "Home" ? stops[0] : e.key === "End" ? stops.at(-1) : back ? step(-1) : NEXT.has(e.key) ? step(1) : null;
    if (!to && !back && !NEXT.has(e.key)) return;
    e.preventDefault();
    if (to && !(e.repeat && going)) go(to, false);
  });
}
