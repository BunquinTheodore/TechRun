// Engine: builds the scenes, fits the stage, maps scroll to film time, draws the overlays.
// js/loader.js imports it once gsap and Lenis are in, then calls start().
import { CONTENT as C } from "./content.js";
import { buildAll } from "./scenes/index.js";
import { IDLE_POSE, makePoser, clamp, esc } from "./scenes/util.js";
import { FIELD_BG, LIGHT_FIELDS, rgba } from "./palette.js";
import { initWaitlist } from "./waitlist.js";
import { initKeys, isPlainKey } from "./keys.js";
import { buildAbout } from "./about-text.js";
import { PORTRAIT, PORTRAIT_QUERY, PORTRAIT_TOP, PORTRAIT_BOTTOM, SW, SH, DH } from "./stage.js";

const SCENE_PX = 520;          // scroll px for a 2.5s scene; others scale with duration (clamped)
const HOLD_PX = 360;           // extra scroll a resting frame stays put for
const IRIS_SEC = 0.55;         // length of the scene-to-scene iris
const IRIS_SIZE = 4500;        // iris circle diameter, stage px
// the film opens on READY / SET. (access-granted), exactly where the loading screen in index.html leaves off
const BOOT_GATE = ["collapse-to-the-dot", 1.24];  // autoplay holds on the start line until the first page's pictures are in
const FIRST_PAGE = "name";
const LANDING = [FIRST_PAGE, 1.5];
const STRAIGHT_IN = 0.45;      // s of the opening a visitor who goes straight in still sees: SET. lighting up
const HURRY = 4;               // speed of the first page's entrance once the visitor asks to move on
const GUN_SAFETY_MS = 15000;   // never leave the boot held at the gate
const COLOR = FIELD_BG;
const REST_SLUG = "laced-rest";
// 90s wallpaper behind each page: [C.assets.bg key, field colour washed over it, wash opacity override].
// Intro scenes (access-granted, collapse-to-the-dot) stay plain ink.
const WALLPAPERS = {
  name: ["bliss", "lime"], "distances-rest": ["desktop", "ink", 0.88], "showcase-1": ["hills", "paper"],
  "highlights-rest": ["icons", "cyan"], blast: ["terminal", "lime", 0.86],
};
const WASH = 0.8;              // default field colour opacity over the wallpaper (keeps text AA legible)
const WALL_FADE = 0.4;         // s the wallpaper fades in over the scene's solid field (seamless after an iris)
const WALL_AT = { blast: 0.45 }; // blast floods lime with its own iris first; the wallpaper comes in after it
const NO_TRACK = new Set(["blast"]); // scenes shown without the progress track and runner

const $ = (id) => document.getElementById(id);
const stage = $("stage"), viewport = $("viewport"), gunCanvas = $("gun"), starsCanvas = $("stars");
const hud = $("hud"), actEl = $("act"), cueTextEl = $("cueText"), grainEl = $("grain");
const coarse = matchMedia("(pointer: coarse)").matches;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
let still = calm.matches;

document.documentElement.classList.toggle("portrait", PORTRAIT);

// ---------- shared state ----------
const state = { ...IDLE_POSE, px: -16 };
const P = makePoser(state);
const mouse = { x: innerWidth / 2, y: innerHeight / 2, nx: 0, ny: 0, sx: 0, sy: 0 };
let clock = 0, gunReal = null, gunReady = false;

// scenes always receive this proxy; it works (returns null) before or without the real shoe
const gunApi = {
  project: (part) => (gunReal ? gunReal.project(part) : null),
  pick: (x, y) => (gunReal ? gunReal.pick(x, y) : null),
  highlight: (part) => gunReal?.highlight(part),
  setVisible: (v) => gunReal?.setVisible(v),
};
const env = { shoe: gunApi, mouse, clock: 0, C };

// ---------- grain ----------
function makeGrain() {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d"), img = g.createImageData(256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    grainEl.style.backgroundImage = `url(${c.toDataURL("image/png")})`;
  } catch (e) { console.error("grain", e); }
}

// ---------- build scenes ----------
const endField = (s) => (s.turn ? s.turn[1] : s.field === "quad" ? "ink" : s.field);
const startField = (s) => (s.field === "quad" ? "ink" : s.field);
// Images load just ahead of their scene (and the rest once the film lands), not all at boot, so the
// opening frames are not queued behind a few hundred KB of later artwork on a phone connection.
const LOAD_AHEAD = 3;          // scenes past the active one whose images are fetched
const deferImgs = (html) => html.replace(/<img\b([^>]*?)\ssrc=/g, "<img$1 data-src=");
function hydrate(scene) {
  if (!scene || scene.hydrated) return;
  scene.hydrated = true;
  const wall = scene.root.querySelector(":scope > .scene-bg[data-bg]");
  if (wall) {
    wall.style.backgroundImage = `linear-gradient(${wall.dataset.wash}, ${wall.dataset.wash}), url("${wall.dataset.bg}")`;
    wall.removeAttribute("data-bg");
  }
  for (const img of scene.root.querySelectorAll("img[data-src]")) {
    img.src = img.dataset.src;
    img.removeAttribute("data-src");
  }
}
const whenIdle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200));
const mountScene = (s, eager) => {
  const root = document.createElement("div");
  root.className = `scene ${s.field}${s.stars && s.field === "ink" ? " starry" : ""}`;
  root.dataset.slug = s.slug;
  if (s.rest) root.dataset.rest = s.rest;
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", s.name);
  const html = eager ? s.html || "" : deferImgs(s.html || "");
  // portrait layouts are drawn on a 1080 x DH frame, centred in the (possibly taller) stage
  root.innerHTML = SH > DH
    ? `<div class="pframe" style="position:absolute;left:0;top:${Math.round((SH - DH) / 2)}px;width:${SW}px;height:${DH}px">${html}</div>`
    : html;
  addWallpaper(root, s.slug);
  stage.insertBefore(root, gunCanvas);
  return root;
};
// full-bleed wallpaper layer under the scene's content; hydrate() sets its image, so boot stays light
function addWallpaper(root, slug) {
  const [key, wash, alpha = WASH] = WALLPAPERS[slug] || [];
  const src = key && C.assets?.bg?.[key];
  if (!src) return;
  const el = document.createElement("div");
  el.className = "scene-bg";
  el.dataset.bg = src;
  el.dataset.wash = rgba(wash, alpha);
  el.setAttribute("aria-hidden", "true");
  root.classList.add("has-bg");
  root.prepend(el);
}
function fadeWallpaper(root, tl, slug) {
  const el = root.querySelector(":scope > .scene-bg");
  if (!el) return;
  tl.fromTo(el, { opacity: 0 }, { opacity: 1, duration: WALL_FADE, ease: "power1.out", immediateRender: true }, WALL_AT[slug] ?? 0);
}
function addIris(root, tl, s, next) {
  const el = document.createElement("div");
  el.className = "iris";
  const at = s.irisAt || [SW / 2, SH / 2];
  const [x, y] = Array.isArray(at) ? at : [at.x, at.y];
  Object.assign(el.style, {
    left: `${x}px`, top: `${y}px`, width: `${IRIS_SIZE}px`, height: `${IRIS_SIZE}px`,
    margin: `${-IRIS_SIZE / 2}px 0 0 ${-IRIS_SIZE / 2}px`, background: COLOR[startField(next)],
  });
  root.appendChild(el);
  const at0 = Math.max(0, s.dur - IRIS_SEC);
  // hidden until the wipe starts, or the parked 2% circle shows as a dot in the middle of the frame
  gsap.set(el, { scale: 0.02, autoAlpha: 0 });
  tl.set(el, { autoAlpha: 1 }, at0);
  tl.fromTo(el, { scale: 0.02 }, { scale: 1, duration: IRIS_SEC, ease: "power3.in", immediateRender: false }, at0);
}

let defs = [];
try { defs = buildAll(C, P); } catch (e) { console.error("scenes", e); }
const scenes = [];
let acc = 0;
defs.forEach((s, i) => {
  const root = mountScene(s, i === 0);
  const tl = gsap.timeline({ paused: true });
  try { s.anim?.(root, tl, env); } catch (e) { console.error("anim", s.slug, e); }
  fadeWallpaper(root, tl, s.slug);
  const next = defs[i + 1];
  if (next && endField(s) !== startField(next)) addIris(root, tl, s, next);
  tl.set({}, {}, s.dur); // the timeline is exactly as long as the scene
  scenes.push({ ...s, root, tl, t0: acc, field0: startField(s), wall: root.querySelector(":scope > .scene-bg"), hydrated: false });
  acc += s.dur;
});
const bySlug = Object.fromEntries(scenes.map((s) => [s.slug, s]));
const TOTAL_T = acc;
const END = Math.max(0, TOTAL_T - 0.001);
const timeOf = (slug, sec = 0) => (bySlug[slug] ? bySlug[slug].t0 + sec : null);
if (!bySlug[FIRST_PAGE]) throw new Error("the first page did not build"); // js/loader.js falls back to the plain page
const REST_T = timeOf(...LANDING), FIRST_T = timeOf(FIRST_PAGE);
const GATE_T = Math.min(REST_T, timeOf(...BOOT_GATE) ?? REST_T);
const sceneAt = (time) => scenes.find((s) => time < s.t0 + s.dur) || scenes.at(-1);
// a scene's finished frame: reduced motion shows only these, one per scene, instead of scrubbing through the moves
const finished = (s) => (s === scenes.at(-1) ? END : s.t0 + (s.restAt ?? s.dur * 0.55));

// ---------- scroll map ----------
const SEG = [];
let totalPx = 0;
const addSeg = (px, t0, t1) => {
  if (px <= 0.5) return;
  SEG.push({ y0: totalPx, y1: totalPx + px, t0, t1 });
  totalPx += px;
};
for (const s of scenes) {
  const a = Math.max(s.t0, REST_T), b = s.t0 + s.dur;
  if (b <= REST_T) continue;
  const len = SCENE_PX * clamp(s.dur / 2.5, 0.8, 1.7) * ((b - a) / s.dur);
  const hold = s.t0 + (s.restAt ?? s.dur * 0.55);
  if (s.rest && hold > a + 0.001 && hold < b - 0.001) {
    const first = (len * (hold - a)) / (b - a);
    addSeg(first, a, hold); addSeg(HOLD_PX, hold, hold); addSeg(len - first, hold, b);
  } else addSeg(len, a, b);
}
function scrollToTime(y) {
  if (!SEG.length) return REST_T;
  const g = SEG.find((x) => y < x.y1) || SEG.at(-1);
  const span = g.y1 - g.y0;
  const p = span > 0 ? clamp((y - g.y0) / span) : 1;
  return Math.min(END, g.t0 + (g.t1 - g.t0) * p);
}
// resting frames in scroll px, for the keyboard: the first page, every hold, the end
const stops = [
  { y: 0, scene: bySlug[FIRST_PAGE] },
  ...SEG.filter((g) => g.t0 === g.t1).map((g) => ({ y: Math.round((g.y0 + g.y1) / 2), scene: sceneAt(g.t0) })),
  { y: Math.round(totalPx), scene: scenes.at(-1) },
];
const lenis = new Lenis({ lerp: 0.085, smoothWheel: !still, wheelMultiplier: 0.9, touchMultiplier: 1.4 });
lenis.stop();

// waitlist dialog: while it is open the frame loop holds the film (autoplay included) and Lenis ignores input
let modal = false;
initWaitlist({
  C,
  onOpen: () => { modal = true; lenis.stop(); },
  onClose: () => { modal = false; if (!autoplay && !frozen) lenis.start(); },
});

// ---------- fit ----------
let view = { s: 1, ox: 0, oy: 0 };
const gunPixelRatio = () => {
  const want = Math.max(1, view.s * devicePixelRatio);
  return coarse ? clamp(want, 0.75, 1.25) : Math.min(2, want);
};
function sizeStars() {
  const w = innerWidth, h = innerHeight, k = Math.min(2, devicePixelRatio);
  starsCanvas.width = Math.round(w * k); starsCanvas.height = Math.round(h * k);
  Object.assign(starsCanvas.style, { width: `${w}px`, height: `${h}px` });
  const want = clamp(Math.round((w * h * 170) / (1920 * 1080)), 60, 320);
  while (stars.length < want) stars.push(makeStar());
  stars.length = want;
  starsK = k;
}
function fit() {
  const w = innerWidth, h = innerHeight;
  if (PORTRAIT) {
    // fit the frame into the band between the HUD corners and the runner track, so nothing sits under them
    const avail = Math.max(1, h - PORTRAIT_TOP - PORTRAIT_BOTTOM), s = Math.min(w / SW, avail / SH);
    view = { s, ox: (w - SW * s) / 2, oy: PORTRAIT_TOP + (avail - SH * s) / 2 };
  } else {
    const s = Math.min(w / SW, h / SH);
    view = { s, ox: (w - SW * s) / 2, oy: (h - SH * s) / 2 };
  }
  const s = view.s;
  stage.style.transform = `translate(${view.ox}px, ${view.oy}px) scale(${s})`;
  stage.style.setProperty("--k", String(1 / s));
  document.body.style.height = `${h + totalPx}px`;
  // wallpaper layers cover the whole viewport (in stage px), letterbox margins included
  for (const [k, v] of [["l", -view.ox], ["t", -view.oy], ["w", w], ["h", h]]) stage.style.setProperty(`--bg-${k}`, `${(v / s).toFixed(1)}px`);
  sizeStars();
  gunReal?.setPixelRatio(gunPixelRatio());
  measureTrack();
}

// ---------- stars (screen coordinates, pushed by the cursor) ----------
const stars = [];
let starsK = 1, starsWanted = false, starsLastOn = -9;
function makeStar(edge = false) {
  return {
    x: Math.random() * innerWidth, y: edge ? innerHeight + 4 : Math.random() * innerHeight, tx: 0, ty: 0,
    a: 0, ta: 0.1 + Math.random() * 0.6, r: 0.6 + Math.floor(Math.random() * 2),
    dx: (Math.random() - 0.5) * 0.1, dy: (Math.random() - 0.5) * 0.1 - 0.06,
  };
}
const starCtx = starsCanvas.getContext("2d");
function drawStars() {
  if (starsWanted) starsLastOn = clock;
  else if (clock - starsLastOn > 0.7) return;
  const w = innerWidth, h = innerHeight, R = 140;
  starCtx.setTransform(1, 0, 0, 1, 0, 0);
  starCtx.clearRect(0, 0, starsCanvas.width, starsCanvas.height);
  starCtx.setTransform(starsK, 0, 0, starsK, 0, 0);
  for (const p of stars) {
    const dx = p.x + p.tx - mouse.x, dy = p.y + p.ty - mouse.y, d = Math.hypot(dx, dy);
    if (d < R && !still) {
      const f = (((R - d) / R) ** 2) * 25, ang = Math.atan2(dy, dx);
      p.tx += (Math.cos(ang) * f) / 50; p.ty += (Math.sin(ang) * f) / 50;
    } else { p.tx -= p.tx / 50; p.ty -= p.ty / 50; }
    if (!still) { p.x += p.dx; p.y += p.dy; }
    p.a += (p.ta - p.a) * 0.05;
    if (p.x < -4 || p.x > w + 4 || p.y < -4 || p.y > h + 4) Object.assign(p, makeStar(true), { a: 0 });
    starCtx.beginPath();
    starCtx.arc(p.x + p.tx, p.y + p.ty, p.r, 0, Math.PI * 2);
    starCtx.fillStyle = rgba("paper", p.a.toFixed(3));
    starCtx.fill();
  }
}

// ---------- pointer (the 90s pixel cursor itself is pure CSS, see css/style.css) ----------
addEventListener("pointermove", (e) => {
  mouse.x = e.clientX; mouse.y = e.clientY;
  mouse.nx = (e.clientX / innerWidth) * 2 - 1; mouse.ny = -((e.clientY / innerHeight) * 2 - 1);
});

// ---------- kit panel + ring (laced-rest) ----------
const panel = document.createElement("div"), ring = document.createElement("i");
panel.id = "skills"; ring.id = "ring";
panel.setAttribute("role", "status"); panel.setAttribute("aria-live", "polite");
ring.setAttribute("aria-hidden", "true");
document.body.appendChild(panel);
stage.appendChild(ring);
let hovered = null, active = null;
const PART_ORDER = Object.keys(C.kit || {});

function panelHtml(part) {
  const kit = C.kit?.[part];
  if (!kit) return "";
  const n = String(PART_ORDER.indexOf(part) + 1).padStart(2, "0");
  const items = kit.items.map((it, i) => `<li${kit.primary.includes(i) ? ' class="p"' : ""}>${esc(it)}</li>`).join("");
  return `<small><span>Part · ${esc(kit.part)}</span><b>${n}/${String(PART_ORDER.length).padStart(2, "0")}</b></small>` +
    `<strong>${esc(kit.group)}</strong><ul>${items}</ul>`;
}
function placePanel(x, y) {
  const w = panel.offsetWidth, h = panel.offsetHeight, M = 12, G = 24;
  let left = x + G + w <= innerWidth - M ? x + G : x - G - w;
  let top = y + G + h <= innerHeight - M ? y + G : y - G - h;
  left = clamp(left, M, Math.max(M, innerWidth - w - M));
  top = clamp(top, M, Math.max(M, innerHeight - h - M));
  gsap.set(panel, { left, top });
}
function placeRing() {
  if (!hovered) return;
  const pt = gunApi.project(hovered);
  if (pt) gsap.set(ring, { left: pt[0], top: pt[1] });
}
function setHover(part, x, y) {
  if (part !== hovered) {
    hovered = part;
    gunApi.highlight(part);
    for (const c of document.querySelectorAll(".chip[data-part]")) c.classList.toggle("on", !!part && c.dataset.part === part);
    if (part) panel.innerHTML = panelHtml(part);
    gsap.to(panel, { autoAlpha: part ? 1 : 0, y: part || still ? 0 : 8, duration: 0.2, ease: "power2.out", overwrite: "auto" });
    if (part) {
      placeRing();
      gsap.fromTo(ring, { scale: still ? 1 : 1.9, rotation: still ? 0 : -70, opacity: 0 },
        { scale: 1, rotation: 0, opacity: 1, duration: still ? 0.2 : 0.42, ease: "expo.out", overwrite: true });
    } else gsap.to(ring, { scale: 0.6, opacity: 0, duration: 0.2, ease: "power2.in", overwrite: true });
  }
  if (part && x != null) placePanel(x, y);
}
const inRest = () => active && active.slug === REST_SLUG;
const partUnder = (e) => {
  const chip = e.target.closest?.(".chip[data-part]");
  if (chip) return chip.dataset.part;
  return gunApi.pick(e.clientX, e.clientY);
};
addEventListener("pointermove", (e) => {
  if (e.pointerType === "touch" || !inRest()) return;
  setHover(partUnder(e), e.clientX, e.clientY);
});
document.documentElement.addEventListener("pointerleave", () => setHover(null));
let down = null;
addEventListener("pointerdown", (e) => { down = e.pointerType === "mouse" ? null : [e.clientX, e.clientY, e.timeStamp]; });
addEventListener("pointerup", (e) => {
  if (!down || !inRest()) return;
  const [x, y, ts] = down;
  down = null;
  if (Math.hypot(e.clientX - x, e.clientY - y) > 12 || e.timeStamp - ts > 600) return;
  const part = partUnder(e);
  setHover(part === hovered ? null : part, e.clientX, e.clientY);
});
// keyboard: Tab onto a chip opens its panel under it
for (const chip of document.querySelectorAll(".chip[data-part]")) {
  if (chip.tabIndex < 0) chip.tabIndex = 0;
  chip.addEventListener("focus", () => {
    const r = chip.getBoundingClientRect();
    setHover(chip.dataset.part, r.left, r.bottom - 24);
  });
  chip.addEventListener("blur", () => setHover(null));
}

// ---------- pixel runner: rides #track along the bottom, positioned by film progress ----------
const CAST = ["cyber", "hoodie", "cap"];   // acts 00-02, 03-05, 06-08
const ACTS_PER_RUNNER = 3;
const RUN_ON = 1300, RUN_OFF = 520;        // smoothed scroll speed (px/s): walk -> run above ON, back below OFF
const GAIT_HOLD = 0.35;                    // s a gait must be wanted before it switches (no flicker)
const VEL_RATE = 7;                        // 1/s velocity smoothing
const FACE_MIN = 160;                      // px/s before the runner turns to face the scroll direction
const track = document.createElement("div"), trackFill = document.createElement("i"), runner = document.createElement("div");
track.id = "track"; runner.id = "runner";
track.appendChild(trackFill);
const sprites = {};
for (const who of CAST) {
  for (const gait of ["walk", "run"]) {
    const src = C.assets?.runners?.[who]?.[gait];
    if (!src) continue;
    const img = new Image();
    img.alt = ""; img.decoding = "async"; img.draggable = false; img.dataset.src = src; // fetched when the film lands
    runner.appendChild(img);
    sprites[`${who}-${gait}`] = img;
  }
}
for (const el of [track, runner]) { el.setAttribute("aria-hidden", "true"); document.body.appendChild(el); }
function loadSprites() {
  for (const img of Object.values(sprites)) {
    if (!img.dataset.src) continue;
    img.src = img.dataset.src;
    img.removeAttribute("data-src");
  }
}
const rs = { v: 0, lastY: null, gait: "walk", want: "walk", wantFor: 0, face: 1, faceShown: null, key: "", shown: null, x: null, p: null, left: 0, span: 0 };

// the fixed "Powered by" sign-off sets where the track ends, so the runner never reaches #act
function measureTrack() {
  document.documentElement.style.setProperty("--act-w", `${Math.ceil(actEl.getBoundingClientRect().width)}px`);
  const r = track.getBoundingClientRect();
  rs.left = r.left; rs.span = Math.max(0, r.width - runner.offsetWidth);
  rs.x = rs.p = null;
}
const castFor = (act) => {
  const n = parseInt(act, 10);
  return CAST[clamp(Math.floor((Number.isFinite(n) ? n : 0) / ACTS_PER_RUNNER), 0, CAST.length - 1)];
};
function updateRunner(dt, cueOn) {
  const s = active;
  const visible = !!s && !autoplay && !cueOn && s.field !== "quad" && !NO_TRACK.has(s.slug);
  if (visible !== rs.shown) { runner.classList.toggle("on", visible); track.classList.toggle("on", visible); rs.shown = visible; }
  // smoothed scroll velocity (px/s); decays to zero while the film is not under the scroll's control
  const y = lenis.scroll;
  const raw = !autoplay && !frozen && rs.lastY != null && dt > 0 ? (y - rs.lastY) / dt : 0;
  rs.lastY = autoplay || frozen ? null : y;
  rs.v += (raw - rs.v) * (1 - Math.exp(-dt * VEL_RATE));
  const speed = Math.abs(rs.v);
  const want = rs.gait === "walk" ? (speed > RUN_ON ? "run" : "walk") : (speed < RUN_OFF ? "walk" : "run");
  rs.wantFor = want === rs.want ? rs.wantFor + dt : 0;
  rs.want = want;
  if (want !== rs.gait && rs.wantFor >= GAIT_HOLD * (want === "run" ? 0.4 : 1)) rs.gait = want;
  if (rs.v > FACE_MIN) rs.face = 1; else if (rs.v < -FACE_MIN) rs.face = -1;
  if (!s) return;
  const key = `${castFor(s.act)}-${rs.gait}`;
  if (key !== rs.key && sprites[key]) {
    sprites[rs.key]?.classList.remove("on");
    if (sprites[key].dataset.src) loadSprites();
    sprites[key].classList.add("on");
    runner.classList.toggle("run", rs.gait === "run");
    rs.key = key;
  }
  const p = TOTAL_T > 0 ? clamp(t / TOTAL_T) : 0;
  const x = Math.round(rs.left + p * rs.span);
  if (x !== rs.x || rs.face !== rs.faceShown) {
    runner.style.transform = `translate3d(${x}px, 0, 0) scaleX(${rs.face})`;
    rs.x = x; rs.faceShown = rs.face;
  }
  if (Math.abs(p - (rs.p ?? -1)) > 0.0005) { trackFill.style.transform = `scaleX(${p.toFixed(4)})`; rs.p = p; }
}

// ---------- film time ----------
let t = 0, autoplay = true, frozen = false;
let running = false, picturesIn = false, straight = false, hurry = false, circle = null, lastWheel = -1e4, onOpen = null;
let lastGunVis = null, lastField = null, lastTone = null, starsOpacity = null;

function fieldAt(s, st) {
  let f = s.field0;
  if (s.turn && st >= s.turn[0]) f = s.turn[1];
  return f;
}
function show(time) {
  const s = sceneAt(time);
  if (s !== active) {
    const at = scenes.indexOf(s);
    for (let k = at; k <= at + LOAD_AHEAD; k++) hydrate(scenes[k]);
    active?.root.classList.remove("on");
    s.root.classList.add("on");
    active = s;
    if (s.slug !== REST_SLUG && hovered) setHover(null);
  }
  const st = clamp(time - s.t0, 0, s.dur);
  s.tl.totalTime(st, false);

  const f = fieldAt(s, st);
  const next = scenes[scenes.indexOf(s) + 1];
  const bgField = next && st > s.dur - 0.25 && endField(s) !== startField(next) ? startField(next) : f;
  if (bgField !== lastField) { viewport.style.backgroundColor = COLOR[bgField]; lastField = bgField; }
  const tone = `${LIGHT_FIELDS.has(f)}|${s.field === "quad"}`;
  if (tone !== lastTone) {
    lastTone = tone;
    for (const el of [hud, actEl]) {
      el.classList.toggle("light", LIGHT_FIELDS.has(f));
      el.classList.toggle("off", s.field === "quad");
    }
    track.classList.toggle("light", LIGHT_FIELDS.has(f));
    runner.classList.toggle("light", LIGHT_FIELDS.has(f));
  }
  const wantStars = f === "ink" && !s.wall && !!(s.stars || (s.turn && s.turn[1] === "ink"));
  starsWanted = wantStars;
  if (starsOpacity !== wantStars) { starsCanvas.style.opacity = wantStars ? "1" : "0"; starsOpacity = wantStars; }

  const gv = !!s.shoe;
  if (gv !== lastGunVis) { gunCanvas.style.visibility = gv ? "" : "hidden"; gunReal?.setVisible(gv); lastGunVis = gv; }

  env.clock = clock;
  if (s.tick) {
    try { s.tick(s.root, st, env); } catch (e) { console.error("tick", s.slug, e); s.tick = null; }
  }
  if (gunReal && gv) {
    try {
      gunReal.render({ sway: still ? [0, 0] : [mouse.sy * -0.2, mouse.sx * 0.2], light: [mouse.sx * 2.2, mouse.sy * 1.2], t: clock });
    } catch (e) { console.error("gun render", e); gunReal = null; }
  }
  placeRing();
}

let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05); // the first frame can carry a time from before start()
  last = now; clock += dt;
  const k = 1 - Math.exp(-dt * 6);
  mouse.sx += (mouse.nx - mouse.sx) * k; mouse.sy += (mouse.ny - mouse.sy) * k;
  if (frozen || modal) {
    // held by __seek or the waitlist dialog
  } else if (autoplay) {
    t = Math.min(t + dt * (hurry && t >= FIRST_T ? HURRY : 1), gunReady && picturesIn ? REST_T : GATE_T);
    if (straight && t >= STRAIGHT_IN) goIn();
    if (t >= FIRST_T) seen();
    if (t >= REST_T) land();
  } else {
    lenis.raf(now);
    t = scrollToTime(lenis.scroll);
    if (still) t = finished(sceneAt(t));
  }
  const cueOn = !autoplay && !frozen && t < REST_T + 0.15;
  cueTextEl.classList.toggle("on", cueOn);
  show(t);
  updateRunner(dt, cueOn);
  drawStars();
  requestAnimationFrame(frame);
}

// ---------- the opening ----------
// Straight in (a key, a tap, a scroll, or a visitor who saw the opening earlier today): the lime circle the film cuts
// with opens over whatever is on screen and the first page plays. On the first page itself it only speeds things up.
function goIn() {
  if (t >= FIRST_T) { hurry = true; return; }
  straight = true;             // asked for before the first page's pictures are in: the frame loop asks again
  if (circle || !picturesIn) return;
  const x = view.ox + (SW * view.s) / 2, y = view.oy + (SH * view.s) / 2;
  const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const el = document.createElement("div");
  el.id = "go";
  viewport.appendChild(el);
  circle = gsap.fromTo(el, { clipPath: `circle(0px at ${x}px ${y}px)` }, {
    clipPath: `circle(${Math.ceil(reach)}px at ${x}px ${y}px)`, duration: 0.5, ease: "power3.in",
    onComplete() { straight = false; t = Math.max(t, FIRST_T); show(t); el.remove(); },
  });
}
function seen() { onOpen?.(); onOpen = null; } // js/loader.js remembers the visit
// the first page is in place: the scroll takes the film over
function land() {
  autoplay = false;
  seen();
  loadSprites();
  whenIdle(() => scenes.forEach(hydrate));
  // let a wheel flick that skipped the opening run out first, so it does not also skip the first page
  const from = performance.now();
  (function release() {
    const now = performance.now();
    if (now - lastWheel < 140 && now - from < 700) setTimeout(release, 60);
    else if (!modal) lenis.start();
  })();
}
function wireOpening() {
  const ask = () => { if (autoplay && !modal && !frozen) goIn(); };
  addEventListener("pointerdown", ask, { passive: true });
  addEventListener("wheel", (e) => {
    const fresh = e.timeStamp - lastWheel > 250; // one flick is many events: only its first one counts
    lastWheel = e.timeStamp;
    if (fresh) ask();
  }, { passive: true });
  addEventListener("keydown", (e) => {
    if (!autoplay || modal || !isPlainKey(e)) return;
    if (/^( |Arrow|Page|Home|End)/.test(e.key) && !e.target.closest?.("a, button")) e.preventDefault();
    ask();
  });
  // something else moved the page (the scroll bar, find in page, a script): follow it
  addEventListener("scroll", () => { if (autoplay && !frozen && scrollY > 4) land(); }, { passive: true });
}

calm.addEventListener("change", () => {
  still = calm.matches;
  lenis.options.smoothWheel = !still;
});

const inOut = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2);
initKeys({
  stops,
  film: {
    ready: () => running && !autoplay && !frozen && !modal,
    y: () => lenis.scroll,
    scene: () => active,
    // `quick` is a Tab press: focus lands when the scene is in, so it must not take long
    move(y, quick, done) {
      const after = () => requestAnimationFrame(() => requestAnimationFrame(done)); // the new frame is drawn by then
      const duration = quick ? 0.5 : clamp(Math.abs(y - lenis.scroll) / 1100, 0.6, 1.5);
      lenis.scrollTo(y, still ? { immediate: true, onComplete: after } : { duration, easing: inOut, onComplete: after });
    },
  },
});

// debug: freeze the loop on a scene time, e.g. __seek("blast", 2)
window.__seek = (slug, sec = 0) => {
  const time = typeof slug === "number" ? slug : timeOf(slug, sec);
  if (time == null) return null;
  frozen = true; autoplay = false;
  document.documentElement.classList.add("film");
  t = clamp(time, 0, END);
  show(t); updateRunner(0, false); drawStars();
  return { t, gunReady, shot: active.slug };
};
window.__shots = scenes;

// ---------- boot ----------
async function loadGun() {
  if (!scenes.some((s) => s.shoe)) { gunReady = true; return; } // no 3D scenes in this cut: skip three.js entirely
  try {
    const { mountShoe } = await import("./shoe.js");
    gunReal = await mountShoe(gunCanvas, state, { pixelRatio: gunPixelRatio(), interactive: !coarse });
    gunReal?.setVisible(!!active?.shoe);
  } catch (e) {
    console.error("3D layer", e);
    gunReal = null;
  } finally {
    gunReady = true;
  }
}

/**
 * Called once by js/loader.js when the film and its fonts are in. The first frame looks exactly like the loading
 * screen, so the swap cannot be seen. `pictures` resolves when the first page's images are ready (or were waited for
 * long enough); `opened` is called when the first page appears.
 */
export function start({ straightIn = false, pictures = Promise.resolve(), opened = null } = {}) {
  running = true; straight = straightIn; onOpen = opened;
  history.scrollRestoration = "manual";
  window.scrollTo(0, 0);
  makeGrain();
  buildAbout(C);
  for (const el of [starsCanvas, gunCanvas, grainEl, hud, cueTextEl]) el.setAttribute("aria-hidden", "true");
  viewport.insertBefore(starsCanvas, stage); // stars sit between the field colour and the (transparent) starry scenes
  stage.style.zIndex = "2";
  for (const el of [stage, gunCanvas]) Object.assign(el.style, { width: `${SW}px`, height: `${SH}px` });
  fit();
  addEventListener("resize", fit);
  // rotating across the portrait/landscape line swaps the scene layouts, which are built once: reload into the other one
  matchMedia(PORTRAIT_QUERY).addEventListener("change", (e) => { if (e.matches !== PORTRAIT) location.reload(); });
  wireOpening();
  loadGun();
  setTimeout(() => { gunReady = true; }, GUN_SAFETY_MS);
  pictures.then(() => { picturesIn = true; });
  if (still && !frozen) { t = REST_T; onOpen?.(); land(); }
  show(t);
  document.documentElement.classList.add("film");
  last = performance.now();
  requestAnimationFrame(frame);
  requestAnimationFrame(() => requestAnimationFrame(() => $("boot")?.classList.add("out"))); // once the film has painted under it
}
