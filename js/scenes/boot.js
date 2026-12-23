// Scenes 01-04: access-granted, collapse-to-the-dot, name, word-burst.
import { pad, q, qa, esc, decode, linkAttrs } from "./util.js";
import { PORTRAIT, SW, SH, DH, lay, floor } from "../stage.js";

// ---------- 02 / 03 shared "READY / SET." block ----------
const READY = "READY", SET = "SET.";
const CX = SW / 2, CY = DH / 2;                // frame centre
// READY / SET type size, as big as the frame allows (Tiny5 READY runs ~3.1em wide): desktop is bound by height
// (two lines + eyebrow + footer above the bottom track), portrait by width (about 1000 of 1080)
const RB_FS = lay(416, 320);
const RB_H = Math.round(RB_FS * 0.824);        // one READY / SET line
// vertical offsets from the frame centre, following the type size
const RB = { eye: RB_H + lay(56, 64), bar: RB_H + 24, foot: RB_H + lay(52, 60) };
// The loading screen (#boot in index.html, css/style.css) draws this same block before any script runs, so a change of
// size or place here has to be made there too.
function readyBlock(p, eyebrow) {
  const line = `position:absolute;left:0;width:${SW}px;text-align:center;white-space:nowrap;font-size:${RB_FS}px;line-height:.82`;
  return `
<div class="${p}grp" style="position:absolute;inset:0;transform-origin:${CX}px ${CY}px">
  <div class="eyebrow ${p}eye" style="position:absolute;left:0;width:${SW}px;justify-content:center;top:${CY - RB.eye}px;font-size:${floor(lay(20, 28))}">${esc(eyebrow)}</div>
  <div class="pixel ${p}l1" style="${line};top:${CY - RB_H}px">${READY}</div>
  <div class="pixel ${p}l2" style="${line};top:${CY}px;color:var(--lime)">${SET}</div>
  <div class="grad-bg ${p}bar" style="position:absolute;left:${CX - lay(300, 240)}px;width:${lay(600, 480)}px;top:${CY + RB.bar}px;height:${floor(6, 3)};transform-origin:0 50%"></div>
  <div class="mono ${p}foot" style="position:absolute;left:0;width:${SW}px;text-align:center;top:${CY + RB.foot}px;font-size:${floor(lay(20, 28))};line-height:1.5;color:var(--ash)">Check-in complete${lay(" &nbsp;·&nbsp; ", "<br>")}start line open</div>
  <i class="${p}line" style="position:absolute;left:${lay(160, 60)}px;width:${SW - 2 * lay(160, 60)}px;top:${CY - 1}px;height:3px;background:var(--lime);box-shadow:0 0 22px var(--lime),0 0 50px var(--lime);opacity:0"></i>
</div>`;
}

function accessHtml(C) {
  return readyBlock("ag-", C.brand.title) + `<div class="ag-flash" style="position:absolute;inset:-800px;background:var(--lime);opacity:0;z-index:9"></div>`;
}

// Opens on the loading screen's last frame: READY lit, SET. still an outline, the bar full. Then SET. lights up.
function accessAnim(root, tl) {
  const eye = q(root, ".ag-eye"), l2 = q(root, ".ag-l2"), foot = q(root, ".ag-foot");
  const outline = document.querySelector("#boot .bt-set")?.cloneNode(true);
  if (outline) {
    q(root, ".ag-grp").append(outline);
    outline.style.cssText = `--u:1px;--fs:${RB_FS};--cy:${CY}px`;
    tl.fromTo(outline, { opacity: 1 }, { opacity: 0, duration: 0.01 }, 0.06);
  }
  tl.fromTo(q(root, ".ag-flash"), { opacity: 0 }, { opacity: 0.5, duration: 0.02, ease: "none" }, 0.04);
  tl.to(q(root, ".ag-flash"), { opacity: 0, duration: 0.35, ease: "power2.out" }, 0.06);
  tl.fromTo(l2, { opacity: 0 }, { opacity: 1, duration: 0.01 }, 0.06);
  decode(tl, l2, SET, 0.06, 0.4);
  decode(tl, eye, "RUNNER CLEARED", 0.06, 0.45);
  tl.from(foot, { opacity: 0, y: 14, duration: 0.35, ease: "power3.out" }, 0.4);
}

function collapseHtml() {
  return readyBlock("cd-", "Runner cleared") + `
<i class="cd-r1" style="position:absolute;left:${CX - 42}px;top:${CY - 42}px;width:84px;height:84px;border-radius:50%;border:2px solid var(--lime)"></i>
<i class="cd-r2" style="position:absolute;left:${CX - 42}px;top:${CY - 42}px;width:84px;height:84px;border-radius:50%;border:2px solid var(--cyan)"></i>
<i class="cd-hx" style="position:absolute;left:${CX - 200}px;width:400px;top:${CY - 1}px;height:1px;background:rgba(var(--paper-rgb),.45)"></i>
<i class="cd-vx" style="position:absolute;top:${CY - 200}px;height:400px;left:${CX - 1}px;width:1px;background:rgba(var(--paper-rgb),.45)"></i>
<i class="cd-dot" style="position:absolute;left:${CX - 12}px;top:${CY - 12}px;width:24px;height:24px;border-radius:50%;background:var(--lime);box-shadow:0 0 27px var(--lime),0 0 70px rgba(var(--lime-rgb),.65);z-index:12"></i>
<div class="mono cd-cap" style="position:absolute;left:0;width:${SW}px;text-align:center;top:${CY + 90}px;font-size:${floor(lay(20, 28))};color:var(--ash)">Start line &nbsp;·&nbsp; KM 0</div>`;
}

function collapseAnim(root, tl) {
  root.classList.add("starry");
  const grp = q(root, ".cd-grp");
  // squash to a line, then the line to a point
  tl.fromTo(q(root, ".cd-line"), { opacity: 0 }, { opacity: 1, duration: 0.2, ease: "power2.out" }, 0.3);
  tl.fromTo(grp, { scaleY: 1 }, { scaleY: 0.012, duration: 0.5, ease: "power3.in" }, 0);
  tl.fromTo(grp, { scaleX: 1 }, { scaleX: 0, duration: 0.42, ease: "power3.in", immediateRender: false }, 0.5);
  tl.fromTo(grp, { opacity: 1 }, { opacity: 0, duration: 0.05, immediateRender: false }, 0.9);

  const dot = q(root, ".cd-dot");
  tl.fromTo(dot, { scale: 0 }, { scale: 1.9, duration: 0.14, ease: "power2.out" }, 0.84);
  tl.fromTo(dot, { scale: 1.9 }, { scale: 1, duration: 0.3, ease: "power2.inOut", immediateRender: false }, 0.98);
  tl.fromTo(q(root, ".cd-r1"), { scale: 0.1, opacity: 0.9 }, { scale: 9, opacity: 0, duration: 0.8, ease: "power2.out" }, 0.9);
  tl.fromTo(q(root, ".cd-r2"), { scale: 0.1, opacity: 0.6 }, { scale: 6, opacity: 0, duration: 0.7, ease: "power2.out" }, 1.1);
  tl.from(q(root, ".cd-hx"), { scaleX: 0, duration: 0.5, ease: "power3.out" }, 1.1);
  tl.from(q(root, ".cd-vx"), { scaleY: 0, duration: 0.5, ease: "power3.out" }, 1.1);
  tl.from(q(root, ".cd-cap"), { opacity: 0, y: 12, duration: 0.4, ease: "power3.out" }, 1.25);
}

// ---------- 04 name (hero on lime): the "first page" with every key detail and the waitlist button ----------
// brand wordmark: TECH / RUN in Tiny5 (pixel), 2027 in Tektur spaced wide
const NAME_FS = lay(232, 204);   // TECHRUN (Tiny5), one line on desktop and portrait
const YEAR_FS = lay(280, 168);   // 2027 (Tektur), about as wide as TECHRUN on desktop
const YEAR_LS = lay(0.3, 0.5);   // 2027 letter spacing (em)
const LOGO_RATIO = 363 / 193;    // C.assets.logo.black is 363 x 193
// desktop: a two column grid inside the 130px margins. Wordmark left; one right column (SIDE, as tall as the wordmark)
// holds tagline, waitlist and details, with the runner under the rule above it.
const NM = { m: 130, logoX: 130, logoY: 58, metaX: 300, metaY: 80, ruleY: 166, ruleW: 1660, blockY: 344 };
const SIDE = { x: 1230, w: 560, top: 344, h: 460 };  // same band as the wordmark; runner centred above it
const ROOMY = SH > DH;         // a tall phone: more height than the 1400px design frame
const RUN_S = lay(144, ROOMY ? 156 : 124), LOGO_H = lay(76, ROOMY ? 92 : 76);
// portrait: one centred column over the whole stage (taller phones get more air between its four groups). It starts
// between the HUD corners, 18px above the frame, because short phones need every pixel.
const COL = { x: 90, w: 900, top: Math.round((DH - SH) / 2), lift: "18px * var(--k)" };

// main hero button: the waitlist dialog until REGISTER_URL is set in content.js, then the registration link
const ARROW = `<svg width="34" height="34" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18 18 6M8 6h10v10" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square"/></svg>`;
function heroCta(R, WL, B) {
  if (R.live) {
    return `<a class="nm-reg nm-c" ${linkAttrs(R.url)} aria-label="${esc(R.label)}: ${esc(B.title)}"><span>${esc(R.label)}</span>${ARROW}</a>
  <div class="nm-note nm-c">${esc(R.note)}</div>`;
  }
  return `<button type="button" class="nm-reg nm-c" data-waitlist="${esc(WL.source)}" aria-haspopup="dialog" aria-label="${esc(WL.label)}: ${esc(B.title)}"><span>${esc(WL.label)}</span>${ARROW}</button>
  <div class="nm-note nm-c">${esc(WL.note)}</div>`;
}

const word = (t) => `<span class="mask nm-m"><span>${esc(t)}</span></span>`;

function nameHtml(C) {
  const B = C.brand, L = B.lines, A = C.assets, O = C.organizer, R = C.register, WL = C.waitlist;
  const S = '.scene[data-slug="name"]';
  const logoW = Math.round(LOGO_H * LOGO_RATIO);
  const flexAlign = PORTRAIT ? "center" : "flex-start";
  const logo = `<img class="nm-mark" src="${esc(A.logo.black)}" alt="${esc(B.name)}" width="${logoW}" height="${LOGO_H}">`;
  const org = `<div class="nm-meta nm-top">${esc(O.label)} ${esc(B.org)}</div>`;
  const runner = `<img class="nm-run" src="${esc(A.runnerStatic.cyber)}" alt="" width="256" height="256">`;
  // the wordmark is one word (TECHRUN) on one line, as in the brand lockup
  const block = `<div class="nm-block">
  <div class="pixel nm-tech">${word(L[0])}${word(L[1])}</div>
  <div class="nm-row"><div class="nm-year">${word(L[2])}</div><span class="nm-pw"><i class="iris nm-iris" style="left:0;top:50%"></i></span></div>
</div>`;
  const cta = `<div class="nm-cta">${heroCta(R, WL, B)}`;
  const partner = `<img class="nm-partner nm-c" src="${esc(A.irunph)}" alt="iRunPH" width="439" height="160">`;
  const title = `<div class="eyebrow">${esc(O.line)}</div>`;
  const place = `<div class="nm-meta nm-loc">${esc(C.location.city)}, ${esc(C.location.country)}<br>${esc(C.location.venue)} &nbsp;·&nbsp; ${esc(O.date)}</div>`;
  return `
<style>
  ${S} .nm-mark { display:block; width:${logoW}px; height:${LOGO_H}px; }
  ${S} .nm-meta { font:600 ${floor(lay(20, 26), lay(10, 12))}/${lay(1.6, 1.5)} var(--mono); letter-spacing:${lay(".22em", ".16em")}; text-transform:uppercase; color:var(--ink); white-space:nowrap; }
  ${S} .nm-rule { display:block; height:3px; background:var(--ink); transform-origin:${lay("0", "50%")} 50%; }
  ${S} .nm-block { z-index:5; transform-origin:${lay("0", "50%")} 100%; }
  ${S} .nm-tech { display:flex; justify-content:${flexAlign}; font-size:${NAME_FS}px; line-height:.84; letter-spacing:.02em; }
  ${S} .nm-year { font:700 ${YEAR_FS}px/.8 var(--sans); letter-spacing:${YEAR_LS}em; margin-right:-${YEAR_LS}em; }
  ${S} .nm-row { display:flex; align-items:flex-end; justify-content:${flexAlign}; margin-top:${lay(36, 30)}px; }
  ${S} .nm-pw { position:relative; display:inline-block; width:0; height:.4em; font-size:${YEAR_FS}px; }
  ${S} .nm-pw .iris { width:3400px; height:3400px; background:var(--ink); z-index:30; margin:0; border-radius:0; }
  ${S} .nm-run { display:block; width:${RUN_S}px; height:${RUN_S}px; image-rendering:pixelated; }
  ${S} .nm-reg { position:relative; display:flex; border:0; padding:0 44px; white-space:nowrap; align-items:center; justify-content:center; gap:18px;
    min-width:${lay(560, 640)}px; height:${floor(lay(108, 136), lay(44, 50))}; background:var(--ink); color:var(--lime); text-decoration:none;
    font:900 ${floor(lay(40, 54), lay(16, 17))}/1 var(--sans); font-stretch:75%; letter-spacing:.02em; text-transform:uppercase;
    box-shadow:0 18px 40px rgba(var(--ink-rgb),.28); transition:color .16s, top .16s; top:0; }
  ${S} .nm-reg::after { content:""; position:absolute; left:0; right:0; bottom:0; height:8px; background:var(--grad); }
  ${S} .nm-reg::before { content:""; position:absolute; inset:0; background:var(--grad); opacity:0; transition:opacity .16s; }
  @media (hover:hover) { /* lift via top: a CSS transform transition fights the GSAP entrance (left the button 26px low) */
    ${S} .nm-reg:hover { color:var(--ink); top:-4px; } ${S} .nm-reg:hover::before { opacity:1; }
  }
  ${S} .nm-reg:focus-visible { color:var(--ink); top:-4px; } ${S} .nm-reg:focus-visible::before { opacity:1; }
  ${S} .nm-reg:active { color:var(--ink); top:2px; transition-duration:.06s; } ${S} .nm-reg:active::before { opacity:1; transition-duration:.06s; }
  ${S} .nm-reg span, ${S} .nm-reg svg { position:relative; }
  ${S} .nm-reg svg { flex:none; width:.85em; height:.85em; }
  ${S} .nm-title .eyebrow { font-size:${floor(lay(20, 30), lay(10, 12))}; letter-spacing:${lay(".34em", ".2em")}; justify-content:${flexAlign}; }
  ${S} .nm-tag { margin:${lay(20, 14)}px 0 0; font:600 ${floor(48, 15.5)}/1.16 var(--sans); color:var(--ink); text-wrap:balance; }
  ${S} .nm-partner { display:block; width:auto; }
  ${S} .nm-note { white-space:nowrap; font:600 ${floor(lay(16, 26), lay(11, 12))}/1.4 var(--mono); letter-spacing:${lay(".2em", ".16em")}; text-transform:uppercase; color:rgba(var(--ink-rgb),.78); }
${PORTRAIT ? `
  ${S} .nm-col { position:absolute; left:${COL.x}px; top:calc(${COL.top}px - ${COL.lift}); width:${COL.w}px; height:calc(${SH}px + ${COL.lift}); display:flex; flex-direction:column;
    align-items:center; justify-content:space-evenly; text-align:center; }
  ${S} .nm-col > div { display:grid; justify-items:center; }
  ${S} .nm-head { width:100%; gap:12px; }
  ${S} .nm-head .nm-rule { width:100%; margin-top:16px; }
  ${S} .nm-word { gap:${ROOMY ? 20 : 8}px; }
  ${S} .nm-cta { position:relative; z-index:6; gap:${ROOMY ? 18 : 12}px; }
  ${S} .nm-partner { height:${floor(68, 21)}; margin-top:${ROOMY ? 14 : 4}px; }
  ${S} .nm-foot { gap:${floor(28, 8)}; }` : `
  ${S} .nm-mark { position:absolute; left:${NM.logoX}px; top:${NM.logoY}px; }
  ${S} .nm-top { position:absolute; left:${NM.metaX}px; top:${NM.metaY}px; }
  ${S} .nm-rule { position:absolute; left:${NM.m}px; top:${NM.ruleY}px; width:${NM.ruleW}px; }
  ${S} .nm-block { position:absolute; left:${NM.m}px; top:${NM.blockY}px; }
  ${S} .nm-side { position:absolute; left:${SIDE.x}px; top:${SIDE.top}px; width:${SIDE.w}px; min-height:${SIDE.h}px; z-index:6;
    display:flex; flex-direction:column; justify-content:space-between; gap:16px; }
  ${S} .nm-ey { position:relative; display:inline-block; }
  ${S} .nm-side .nm-run { position:absolute; left:50%; bottom:100%; margin:0 0 16px -${RUN_S / 2}px; }
  ${S} .nm-side .nm-cta { display:grid; justify-items:start; gap:24px; }
  ${S} .nm-bot { display:flex; flex-wrap:wrap; align-items:flex-end; justify-content:space-between; gap:12px 24px; padding-top:24px; border-top:3px solid var(--ink); }
  ${S} .nm-side .nm-partner { height:48px; }`}
</style>
${PORTRAIT ? `<div class="nm-col">
  <div class="nm-head">${logo}${org}<i class="nm-rule"></i></div>
  <div class="nm-word">${runner}${block}</div>
  ${cta}${partner}</div>
  <div class="nm-foot"><div class="nm-title">${title}<p class="nm-tag">${esc(B.tagline)}</p></div><div class="nm-bot">${place}</div></div>
</div>` : `${logo}${org}<i class="nm-rule"></i>${block}
<div class="nm-side">
  <div class="nm-title"><div class="nm-ey">${runner}${title}</div><p class="nm-tag">${esc(B.tagline)}</p></div>
  ${cta}</div>
  <div class="nm-bot">${place}${partner}</div>
</div>`}`;
}

function nameAnim(root, tl) {
  const iris = q(root, ".nm-iris");
  const run = q(root, ".nm-run");
  // the iris stays hidden until the flood: no visible full stop after 2027
  tl.set(iris, { xPercent: -50, yPercent: -50, scale: 0 }, 0);
  tl.from(q(root, ".nm-rule"), { scaleX: 0, duration: 0.8, ease: "power4.out" }, 0.1);
  tl.from(q(root, ".nm-mark"), { opacity: 0, x: lay(-20, 0), y: lay(0, -16), duration: 0.5, ease: "power3.out" }, 0.1);
  tl.from(qa(root, ".nm-top"), { opacity: 0, y: -14, duration: 0.5, ease: "power3.out" }, 0.15);
  tl.from(qa(root, ".nm-m > span"), { yPercent: 118, duration: 0.8, ease: "power4.out", stagger: 0.14 }, 0.0);
  // the pixel runner dashes in along the rule from the left
  tl.from(run, { x: lay(-900, -520), opacity: 0, duration: 1.0, ease: "power4.out" }, 0.15);
  // waitlist block rises in the middle of the frame, ready by the landing rest (1.5s)
  tl.from(qa(root, ".nm-c"), { opacity: 0, y: 26, duration: 0.5, ease: "power3.out", stagger: 0.08 }, 0.6);
  tl.from(q(root, ".nm-title"), { opacity: 0, x: lay(40, 0), y: lay(0, 20), duration: 0.6, ease: "power3.out" }, 0.7);
  tl.from(q(root, ".nm-bot"), { opacity: 0, y: 16, duration: 0.5, ease: "power3.out" }, 0.85);
  tl.fromTo(q(root, ".nm-block"), { scale: 1 }, { scale: 1.035, duration: 1.0, ease: "sine.inOut", immediateRender: false }, 1.55);
  // ... and runs on, out of the frame, when the page is left
  tl.fromTo(run, { x: 0 }, { x: 1100, duration: 0.8, ease: "power2.in", immediateRender: false }, 2.3);
  // post rest: the ink flood grows from a point at the end of 2027
  tl.fromTo(iris, { scale: 0 }, { scale: 1, duration: 0.85, ease: "power3.in", immediateRender: false }, 2.5);
  // the waitlist block sits above the type's stacking context, so it leaves with the flood (and stops taking clicks)
  tl.fromTo(q(root, ".nm-cta"), { autoAlpha: 1 }, { autoAlpha: 0, duration: 0.35, ease: "power2.in", immediateRender: false }, 2.6);
}

// ---------- 05 word burst ----------
const CELLS = [
  { x: 0, y: 0, bg: "var(--cyan)", org: "100% 100%" },
  { x: 960, y: 0, bg: "var(--lime)", org: "0% 100%" },
  { x: 0, y: 540, bg: "var(--orange)", org: "100% 0%" },
  { x: 960, y: 540, bg: "var(--paper)", org: "0% 0%" },
];

// Tektur 900 @75% runs ~0.62em per glyph; keep the longest word (plus its
// square stop) inside the 780px live area of a 960px cell (90px margins).
const WB_MAX_FS = 164, WB_LIVE_W = 740, WB_GLYPH_EM = 0.62, WB_STOP_EM = 0.2;
const wordFs = (words) => {
  const longest = Math.max(...words.map((w) => w.length));
  return Math.min(WB_MAX_FS, Math.floor(WB_LIVE_W / (WB_GLYPH_EM * longest + WB_STOP_EM) / 4) * 4);
};

function burstHtml(C) {
  const words = C.words.slice(0, 4);
  const fs = wordFs(words);
  return words.map((w, i) => {
    const c = CELLS[i];
    return `
<div class="wb-cell" style="position:absolute;left:${c.x}px;top:${c.y}px;width:960px;height:540px;overflow:hidden;background:${c.bg};color:var(--ink);transform-origin:${c.org}">
  <div class="mono" style="position:absolute;left:90px;top:90px;font-size:20px">${pad(i + 1)} / ${pad(words.length)}</div>
  <div class="pixel" style="position:absolute;right:90px;top:64px;font-size:200px;line-height:.8;opacity:.16">${pad(i + 1)}</div>
  <div class="wb-word" style="position:absolute;left:90px;bottom:86px;font:900 ${fs}px/.9 var(--sans);font-stretch:75%;letter-spacing:-.03em;text-transform:uppercase;white-space:nowrap;transform-origin:0 100%">${esc(w)}<i style="display:inline-block;width:.15em;height:.15em;background:var(--ink);margin-left:.05em"></i></div>
</div>`;
  }).join("");
}

function burstAnim(root, tl) {
  const cells = qa(root, ".wb-cell"), words = qa(root, ".wb-word");
  cells.forEach((cell, i) => {
    const at = i * 0.3;
    tl.from(cell, { scale: 0, duration: 0.4, ease: "power3.out" }, at);
    tl.from(words[i], { scale: 1.9, opacity: 0, duration: 0.4, ease: "power4.out" }, at + 0.16);
  });
  // everything pulls back to the centre point, leaving ink
  tl.fromTo(cells, { scale: 1 }, { scale: 0, duration: 0.32, ease: "power3.in", stagger: 0.04, immediateRender: false }, 1.5);
}

// ---------- export ----------
export function scenes(C) {
  const base = { stars: false, turn: null, rest: null, restAt: null, shoe: false };
  return [
    { ...base, slug: "access-granted", name: "Ready, set", act: "00 · Check-in", field: "ink", dur: 1.0, html: accessHtml(C), anim: accessAnim },
    { ...base, slug: "collapse-to-the-dot", name: "Collapse to the dot", act: "00 · Check-in", field: "ink", dur: 1.8, stars: true, html: collapseHtml(), anim: collapseAnim },
    {
      ...base, slug: "name", name: C.brand.title, act: "01 · TechRun", field: "lime", dur: 3.4,
      turn: [3.1, "ink"], rest: "scroll to enter", restAt: 1.5, html: nameHtml(C), anim: nameAnim,
    },
    { ...base, slug: "word-burst", name: "Word burst", act: "01 · TechRun", field: "quad", dur: 2.0, html: burstHtml(C), anim: burstAnim },
  ];
}
