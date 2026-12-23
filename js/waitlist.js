// Waitlist: the hero's "Join the waitlist" button opens a dialog that posts to freewaitlists.com.
import { TOUCH, esc, isCalm } from "./scenes/util.js";

// The pure helpers (validate, payload, response) are exported for the tests in tests/waitlist.test.mjs.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_NAME = 80;
const MAX_EMAIL = 254;
const TIMEOUT_MS = 12000;

export function validate({ name = "", email = "" }) {
  const n = name.trim(), e = email.trim();
  if (!e) return { ok: false, field: "email", error: "Enter your email so we can reach you." };
  if (e.length > MAX_EMAIL || !EMAIL_RE.test(e)) return { ok: false, field: "email", error: "That email doesn't look right." };
  if (n.length > MAX_NAME) return { ok: false, field: "name", error: `Keep your name under ${MAX_NAME} characters.` };
  return { ok: true, name: n, email: e.toLowerCase() };
}

export const buildPayload = ({ name, email }, source) => ({
  email,
  meta: { ...(name ? { name } : {}), source },
});

// freewaitlists answers 201 (added), 200 (already on the list, same id) or 4xx with { error }.
export function readResponse(status, body) {
  // a 2xx means the email is in, even if a proxy strips the body; only an explicit success:false fails it
  if (status >= 200 && status < 300 && body?.success !== false) {
    return { ok: true, fresh: status === 201 };
  }
  const reason = typeof body?.error === "string" && body.error ? body.error : null;
  if (status >= 500 || status === 0) return { ok: false, error: "The waitlist is busy right now. Try again in a minute." };
  if (!reason) return { ok: false, error: "Something went wrong. Try again." };
  return { ok: false, error: reason.endsWith(".") ? reason : `${reason}.` };
}

export async function joinWaitlist(endpoint, fields, source, fetchImpl = fetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildPayload(fields, source)),
      signal: ctrl.signal,
    });
    const body = await res.json().catch(() => null);
    return readResponse(res.status, body);
  } catch (err) {
    console.error("waitlist: request failed", err);
    return { ok: false, error: err?.name === "AbortError" ? "That took too long. Check your connection and try again." : "Couldn't reach the waitlist. Check your connection and try again." };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- dialog ---------- */

const OFFLINE = "You're offline. Connect to the internet and try again.";
const DASH_MS = 260;           // the runner crosses the rest of the button once the answer is in
const CROSS = `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 3l14 14M17 3L3 17" fill="none" stroke="currentColor" stroke-width="3"/></svg>`;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// The runner stands on the top edge of the button: it runs while the email is on its way, and in the last view it runs
// in and stops at the start line (or already stands there when the email was on the list before).
function dialogHtml(W, title, run, still) {
  const focus = (on) => (on ? "autofocus" : ""); // on touch screens an input would pull up the keyboard over the dialog
  return `
<form method="dialog" class="wl-close-form"><button class="wl-x" aria-label="Close">${CROSS}</button></form>
<div class="wl-body" data-view="form">
  <p class="wl-eb">${esc(title)}</p>
  <h2 class="wl-h" id="wl-title" tabindex="-1" ${focus(TOUCH)}>${esc(W.heading)}</h2>
  <p class="wl-lead">${esc(W.lead)}</p>
  <form class="wl-form" novalidate>
    <label class="wl-f"><span>Name <em>optional</em></span>
      <input name="name" type="text" ${focus(!TOUCH)} autocomplete="name" maxlength="80" placeholder="Juan Dela Cruz" enterkeyhint="next"></label>
    <label class="wl-f"><span>Email</span>
      <input name="email" type="email" autocomplete="email" inputmode="email" required maxlength="254" placeholder="you@email.com" enterkeyhint="go" aria-describedby="wl-err"></label>
    <p class="wl-err" id="wl-err" role="alert"></p>
    <div class="wl-road"><img class="wl-runner" src="${esc(run)}" alt="" width="48" height="48" loading="lazy">
      <button class="wl-go" type="submit"><span aria-live="polite">${esc(W.submit)}</span></button></div>
    <p class="wl-fine">${esc(W.fine)}</p>
  </form>
</div>
<div class="wl-body" data-view="done" hidden>
  <p class="wl-eb">${esc(title)}</p>
  <h2 class="wl-h wl-done-h" id="wl-done" tabindex="-1"></h2>
  <p class="wl-lead wl-done-p"></p>
  <div class="wl-road wl-line"><i class="wl-mark"></i><img class="wl-runner" src="${esc(run)}" alt="" width="64" height="64" loading="lazy"><img class="wl-stand" src="${esc(still)}" alt="" width="64" height="64" loading="lazy">
    <button class="wl-go wl-ok" type="button"><span>Back to the film</span></button></div>
</div>`;
}

export function initWaitlist({ C, onOpen = () => {}, onClose = () => {} }) {
  const W = C.waitlist;
  if (!W?.endpoint) return;
  const dlg = document.createElement("dialog");
  dlg.id = "waitlist";
  dlg.setAttribute("data-lenis-prevent", ""); // Lenis is stopped while open; let the dialog scroll natively
  dlg.innerHTML = dialogHtml(W, C.brand.title, C.assets.runners.cyber.run, C.assets.runnerStatic.cyber);
  document.body.appendChild(dlg);

  const $ = (sel) => dlg.querySelector(sel);
  const form = $(".wl-form"), err = $(".wl-err"), road = form.querySelector(".wl-road"), runner = form.querySelector(".wl-runner");
  const go = form.querySelector(".wl-go"), line = $(".wl-line"), { name, email } = form.elements;
  const views = { form: $('[data-view="form"]'), done: $('[data-view="done"]') };
  let busy = false, request = 0; // request numbers the submit in flight; closing the dialog makes its answer stale
  let running = null;

  const label = (text) => { go.firstElementChild.textContent = text; };
  // aria-disabled instead of disabled: a disabled button would drop the keyboard focus out of the form
  const setBusy = (on) => {
    busy = on;
    go.setAttribute("aria-disabled", String(on));
    form.classList.toggle("busy", on);
    name.readOnly = email.readOnly = on;
    label(on ? "Joining…" : W.submit);
    running?.cancel();
    running = on && !isCalm()
      ? runner.animate({ transform: ["translateX(0)", `translateX(${road.clientWidth * 0.8}px)`] }, { duration: TIMEOUT_MS, easing: "cubic-bezier(.1, .7, .3, 1)", fill: "forwards" })
      : null;
  };
  const dash = async () => {
    if (!running) return;
    const from = getComputedStyle(runner).transform;
    const last = runner.animate({ transform: [from, `translateX(${road.clientWidth}px)`] }, { duration: DASH_MS, easing: "ease-in", fill: "forwards" });
    await Promise.race([last.finished, wait(DASH_MS * 2)]);
    last.cancel();
  };
  const show = (v) => {
    views.form.hidden = v !== "form"; views.done.hidden = v !== "done";
    dlg.setAttribute("aria-labelledby", v === "form" ? "wl-title" : "wl-done");
  };
  const setError = (msg = "", field = null) => {
    err.textContent = msg;
    for (const input of [name, email]) {
      if (msg && input === field) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
    }
  };
  const fields = () => ({ name: name.value, email: email.value });

  const open = (source) => {
    if (dlg.open) return;
    dlg.dataset.source = source || W.source;
    show("form");
    setError();
    setBusy(false);
    dlg.showModal();
    onOpen();
  };
  dlg.addEventListener("close", () => { request++; setBusy(false); onClose(); });
  // a click that starts and ends on the backdrop (outside the dialog box) closes it; drags out of an input do not
  const outside = (e) => {
    const r = dlg.getBoundingClientRect();
    return e.target === dlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  };
  let downOutside = false;
  dlg.addEventListener("pointerdown", (e) => { downOutside = outside(e); });
  dlg.addEventListener("click", (e) => { if (downOutside && outside(e)) dlg.close(); downOutside = false; });
  $(".wl-ok").addEventListener("click", () => dlg.close());

  // a finished but wrong email is pointed out when the visitor leaves the field, and the note goes as soon as it is right
  email.addEventListener("blur", () => {
    if (busy || !email.value.trim()) return;
    const v = validate(fields());
    if (!v.ok && v.field === "email") setError(v.error, email);
  });
  form.addEventListener("input", () => {
    if (err.textContent && (!email.hasAttribute("aria-invalid") || validate(fields()).ok)) setError();
    if (!busy) label(W.submit);
  });
  name.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !email.value) { e.preventDefault(); email.focus(); }
  });
  addEventListener("online", () => { if (err.textContent === OFFLINE) { setError(); label(W.submit); } });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const v = validate(fields());
    if (!v.ok) { setError(v.error, form.elements[v.field]); form.elements[v.field].focus(); return; }
    if (navigator.onLine === false) { setError(OFFLINE); label("Try again"); return; }
    setError();
    setBusy(true);
    const mine = ++request;
    const r = await joinWaitlist(W.endpoint, v, dlg.dataset.source || W.source);
    if (mine !== request) return; // dialog was closed while this was in flight
    if (r.ok) await dash();
    if (mine !== request) return;
    setBusy(false);
    if (!r.ok) { setError(r.error); label("Try again"); return; }
    const who = v.name ? `, ${v.name.split(/\s+/)[0]}` : "";
    $(".wl-done-h").textContent = r.fresh ? `You're on the list${who}.` : `You're already on the list${who}.`;
    $(".wl-done-p").textContent = r.fresh ? W.success : W.already;
    form.reset();
    line.classList.toggle("arrive", r.fresh && !isCalm());
    show("done");
    $(".wl-done-h").focus();
  });
  line.addEventListener("animationend", () => line.classList.remove("arrive")); // he has stopped: back to the still frame

  document.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-waitlist]");
    if (!btn) return;
    e.preventDefault();
    open(btn.dataset.waitlist);
  });
  return { open };
}
