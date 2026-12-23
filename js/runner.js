// The pixel runner on a line. Everywhere on this site he means the same: something is on its way (js/waitlist.js, the
// photo search and the order page).
const EST_MS = 12000;          // nobody knows how long an answer takes: quick at first, then slower and slower
const DASH_MS = 260;           // once it is there he runs the rest
const REACH = 0.8;             // how far he gets on his own
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * road:  the element he runs along (needs container-type: inline-size), man: the runner in it,
 * line:  optional line that fills up behind him.
 * run() starts from the left without knowing the end, to(part, ms) goes to a place between 0 and 1, finish() to the end
 * (both resolve when he is there), halt() stops him where he is, reset() puts him back.
 * With reduced motion he never runs: he is simply there.
 */
export function roadRunner(road, man, line = null) {
  let moves = [];
  const x = (part) => `translateX(calc((100cqw - ${man.offsetWidth}px) * ${part}))`;
  const here = () => new DOMMatrixReadOnly(getComputedStyle(man).transform).m41 / (road.clientWidth - man.offsetWidth || 1);
  const reset = () => { for (const m of moves) m.cancel(); moves = []; };
  function move(from, to, duration, easing) {
    reset();
    const how = { duration, easing, fill: "forwards" };
    moves = [man.animate({ transform: [x(from), x(to)] }, how)];
    if (line) moves.push(line.animate({ transform: [`scaleX(${from})`, `scaleX(${to})`] }, how));
    return moves[0].finished.catch(() => {}); // cancelled by the next move
  }
  const to = (part, ms, easing = "ease-in-out") => Promise.race([move(here(), part, calm() ? 0 : ms, easing), wait(ms * 2)]);
  return {
    to,
    reset,
    run() { if (calm()) reset(); else move(0, REACH, EST_MS, "cubic-bezier(.1, .7, .3, 1)"); },
    halt() { for (const m of moves) m.pause(); },
    finish: () => to(1, DASH_MS, "ease-in"),
  };
}
